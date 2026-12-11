# Security

Latchcourse serves a fixed set of browser assets on IPv4 loopback. It checks the requested host and applies a content security policy that restricts scripts and styles to the local origin. The browser keeps the assembly and the resulting traces in memory. There is no upload, account, or persistent document store.

Assembly source and instruction count have explicit limits. The interpreter and each pipeline also stop after a bounded number of instructions or cycles. Keep the server on the local machine and use a supported Node.js release.

Use [GitHub private vulnerability reporting](https://github.com/orivstelq/latchcourse/security) if enabled. Omit private programs from public reports.
