# Code signing policy

**Lumindeck is not signed yet.** The plan is to apply to [SignPath Foundation](https://signpath.org), which signs open
source projects for free. Until then, Windows warns before the installer runs. To check a download, compare it with the
`.sha256` file next to it on the [release page](https://github.com/southjerseysourdough-sys/lumindeck/releases).

## Who does what

| Role                                          | Who                                                                     |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| Author, may change the code                   | [southjerseysourdough-sys](https://github.com/southjerseysourdough-sys) |
| Reviewer, checks what others propose          | [southjerseysourdough-sys](https://github.com/southjerseysourdough-sys) |
| Approver, decides whether a release is signed | [southjerseysourdough-sys](https://github.com/southjerseysourdough-sys) |

## What gets signed

Only the program and the installer that [the release workflow](../.github/workflows/release.yml) builds on GitHub from
a version tag of this repository. Never a file that was built on somebody's computer. Each release is approved by hand.

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or
the person installing or operating it.

Lumindeck shows its window with Microsoft Edge WebView2, a part of Windows that has
[a privacy statement of its own](https://privacy.microsoft.com/privacystatement).

## Report a problem

Open an [issue](https://github.com/southjerseysourdough-sys/lumindeck/issues) if a Lumindeck download looks wrong or
does something it should not.
