# Security

Report a vulnerability in private: [open an advisory](https://github.com/bodenberg/appdimens-mcp/security/advisories/new). Please do not open a public issue for it.

What the server promises:

- It writes no file, makes no network request and runs no command except its own copy of the AppDimens checker.
- It answers only about files inside the folders it was given, after resolving links.
- Over HTTP it listens only on this computer unless told otherwise, and refuses requests with an unknown `Host` or `Origin`. It has no login: put it behind something that has one before opening it to others.
