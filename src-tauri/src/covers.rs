//! Gives the page the covers of tracks, as pictures it can put on the screen by their address.

use std::path::Path;
use std::sync::OnceLock;
use std::sync::mpsc::{Sender, channel};
use std::thread;

use percent_encoding::percent_decode_str;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use thread_priority::{ThreadPriority, set_current_thread_priority};

use crate::state::AppState;

/// `http://cover.localhost/<path>` on Windows.
pub const SCHEME: &str = "cover";
/// The list asks again whenever a row comes into view. After a change to the file the new cover shows
/// this many seconds later at most.
const KEEP: &str = "max-age=60";

struct Wanted {
    path: String,
    responder: UriSchemeResponder,
}

/// One thread for all of them, below everything else: a large cover takes a while to make small.
#[derive(Default)]
pub struct Covers(OnceLock<Sender<Wanted>>);

impl Covers {
    pub fn answer<R: Runtime>(
        &self,
        context: &UriSchemeContext<'_, R>,
        request: &Request<Vec<u8>>,
        responder: UriSchemeResponder,
    ) {
        let path = request.uri().path().trim_start_matches('/');
        let Ok(path) = percent_decode_str(path).decode_utf8() else {
            return responder.respond(response(StatusCode::BAD_REQUEST, Vec::new()));
        };
        let wanted = Wanted {
            path: path.into(),
            responder,
        };
        let sender = self.0.get_or_init(|| {
            let (sender, wanted) = channel::<Wanted>();
            let app = context.app_handle().clone();
            let worker = move || {
                if let Err(e) = set_current_thread_priority(ThreadPriority::Min) {
                    eprintln!("Covers: {e:?}");
                }
                let mut waiting = Vec::new();
                while let Ok(next) = wanted.recv() {
                    waiting.push(next);
                    // The last one asked for goes first: the list has moved on from the others.
                    while let Some(Wanted { path, responder }) = {
                        waiting.extend(wanted.try_iter());
                        waiting.pop()
                    } {
                        responder.respond(find(&app.state::<AppState>(), Path::new(&path)));
                    }
                }
            };
            if let Err(e) = thread::Builder::new().name("covers".into()).spawn(worker) {
                eprintln!("Covers: {e}");
            }
            sender
        });
        if let Err(refused) = sender.send(wanted) {
            let nothing = response(StatusCode::NOT_FOUND, Vec::new());
            refused.0.responder.respond(nothing);
        }
    }
}

fn find(state: &AppState, path: &Path) -> Response<Vec<u8>> {
    let cover = state
        .open_library_or_why()
        .and_then(|library| library.cover(path).map_err(|e| e.to_string()));
    match cover {
        Ok(Some(jpeg)) => response(StatusCode::OK, jpeg),
        Ok(None) => response(StatusCode::NOT_FOUND, Vec::new()),
        Err(_) => response(StatusCode::INTERNAL_SERVER_ERROR, Vec::new()),
    }
}

fn response(status: StatusCode, jpeg: Vec<u8>) -> Response<Vec<u8>> {
    let mut response = Response::new(jpeg);
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("image/jpeg"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static(KEEP),
    );
    response
}
