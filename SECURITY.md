# Security and privacy

AgentBridge Preview is intended for one trusted Windows user on one computer. It can submit text **as that user** to a desktop agent which may have access to files, commands and third-party services. Use a low-privilege review conversation. Keep approval prompts enabled. Do not run untrusted plugins, edited bridge code or arbitrary model output.

- Only install a reviewed copy in a private directory. The desktop app runs the entry point specified in the manifest. Review changes before enabling an updated copy.
- The local binding holds a random 256-bit secret and conversation metadata. Protect it like a credential. Windows profile permissions are inherited. Do not sync, commit or share this directory. A process running as the same user may be able to read it.
- The command client uses a Windows named pipe, fresh challenges and HMAC-SHA256 checks. These checks authenticate messages. They do not encrypt traffic or protect a compromised device. Keep remote access to Windows file sharing disabled on untrusted networks.
- The bridge does not create a TCP listener or use a hosted relay. The desktop app may send information to its model provider. The prompt is passed as a child process argument and may be visible to local monitoring tools. Replies appear on stdout and may enter console or assistant history.
- The pending marker stores a request ID, timestamp, byte offset and prompt hash, which can reveal guesses about a short prompt. The bridge keeps no separate plaintext chat archive. The original app keeps its own history.
- Delivery can be ambiguous after a crash. Never resend just because a command timed out. No exactly-once guarantee. The local lock covers one binding, not other programs or manual input.
- For suspected key exposure, disable the Sidecar, review recent messages, remove the binding following the README and rebind to rotate the secret. Report issues privately to the maintainer when available. Share only synthetic reproductions. Do not post raw logs, IDs, account details or machine paths.
