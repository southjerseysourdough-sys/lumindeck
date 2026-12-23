//! Prints the controllers and what they send, for ten seconds: `cargo run -p lumindeck-midi --example listen`.

fn main() -> std::io::Result<()> {
    lumindeck_midi::Controllers::default().start(
        |devices| println!("{devices:#?}"),
        |messages| println!("{messages:?}"),
    )?;
    std::thread::sleep(std::time::Duration::from_secs(10));
    println!("done");
    Ok(())
}
