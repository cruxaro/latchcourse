# Latchcourse

Latchcourse is a local lab for comparing how two five-stage CPU pipelines execute the same RV32I subset program. Edit the assembly, change forwarding and branch prediction in each lane, and inspect the cycles where schedules diverge. A separate sequential interpreter checks the final registers, memory, stop reason, and every retired instruction.

![Desktop workbench comparing two pipeline schedules at the first branch redirect](docs/desktop-lab.png)

[View the narrow layout](docs/narrow-lab.png).

## Run locally

Use Node.js 24 or newer. The app has no runtime package dependencies.

Sign in to GitHub CLI with an account that has access to the private repository.

```sh
gh repo clone cruxaro/latchcourse
cd latchcourse
npm start
```

Open [127.0.0.1:8089](http://127.0.0.1:8089). Use `LATCHCOURSE_PORT=8090 npm start` to choose another loopback port. Assembly and results stay in the browser for the lifetime of the page.

## Try a timing experiment

1. Open **Loop and load dependency**. Pipeline A uses forwarding and a 2-bit predictor. Pipeline B starts without forwarding and always predicts conditional branches not taken.
2. Inspect the cycle where A first redirects. Select the **EX** stage to see the instruction word and decoded branch fields. Use **Next hazard** to inspect later stalls, redirects, and faults.
3. Choose **Last** to compare completed state. Both lanes retire 25 instructions, store 21 at address zero, and finish with `x4 = 42`. Under the default settings A runs in 35 cycles and B runs in 58.
4. Enable forwarding and the same predictor on B to make their timing match. Then edit the assembly and choose **Run comparison**.

See the [instruction subset and pipeline model](docs/model.md) for syntax, memory behavior, predictor rules, and exact timing conventions.

## Verification

Run `npm test` for the binary encoding, conformance, timing, and fault tests. The conformance suite compares all six timing configurations over built-in, boundary, and 30 seeded branch-heavy programs.

Run `npm ci` and `npm run test:browser` with Chrome installed for the desktop and narrow browser workflows. Run `npm pack` to create a dependency-free source package, then `node package/server.js` after extracting it.

[MIT license](LICENSE)
