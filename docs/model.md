# Instruction subset and pipeline model

Latchcourse models an in-order, single-issue pipeline and a subset of the unprivileged RV32I instruction set. Its cycle counts depend on the rules below. Commercial processors can use different pipeline structures, latencies, and recovery behavior.

## Assembly and architectural state

Programs start at PC zero. Each instruction is four bytes, and registers and data memory begin at zero. The assembler accepts case-insensitive mnemonics, `x0` through `x31`, standard lowercase register aliases such as `sp` and `a0`, labels, signed decimal or hexadecimal immediates, and `#` comments. Labels are case-sensitive. Operands use commas and memory operands use displacement and base syntax such as `8(x2)`.

| Mnemonics | Form | Behavior |
| --- | --- | --- |
| `add sub and or xor` | `rd, rs1, rs2` | Signed 32-bit arithmetic wraps modulo 2³². Bitwise operations use the low 32 bits. |
| `addi` | `rd, rs1, imm` | Adds a sign-extended 12-bit immediate. |
| `lw sw` | `reg, imm(base)` | Loads or stores an aligned word using a signed 12-bit displacement. |
| `beq bne` | `rs1, rs2, label` | Compares the registers. Use a label or signed 13-bit byte displacement relative to the branch PC. |
| `jal` | `rd, label` | Jumps and writes the following PC to `rd`. Use a label or signed 21-bit byte displacement relative to the jump PC. |
| `ebreak`, `halt` | No operands | Stops at the breakpoint address. The breakpoint itself does not retire. |
| `nop` | No operands | Encodes `addi x0, x0, 0`. |

Writes to `x0` have no effect. Instruction words use the actual RV32I encodings. Branch and jump displacements are even in the encoding. A taken control transfer to an address that is not 4-byte aligned faults at the branch or jump. An aligned fetch outside the program faults at its target. Reaching the address immediately after the last word ends the program with no extra instruction.

Data memory is a separate 1 KiB region addressed by byte from 0 through 1023. Loads and stores access aligned words using 32-bit wrapped byte addresses. A misaligned word faults before range checking. Loads of unwritten words return zero. Stores become visible at retirement and are seen by a younger load reaching MEM that cycle. This teaching model stops on faults and has no privileged trap handler.

## What happens each cycle

| Stage | Work |
| --- | --- |
| IF | Fetch the word at the current PC. Use its decoded branch class and immediate to predict the next PC. |
| ID | Interpret register operands and check for data hazards. Capture source values after that cycle’s WB writes. |
| EX | Run the ALU, form a memory address, resolve control transfers, and select bypass values. |
| MEM | Check word address alignment and bounds, read a load, or prepare a store for retirement. |
| WB | Commit register and store effects or stop on a precise fault. |

Cycle inspection shows occupancy at the start of the cycle. The event feed and state tables reflect changes through the end of that cycle. The same selected cycle applies to both lanes. A lane that has finished shows its completed state. The **Oracle final** column always shows the interpreter’s final state.

Without forwarding, a consumer waits while a matching producer occupies EX or MEM. A write in WB is available to ID in the same cycle. With forwarding, EX can consume the current MEM ALU result or the current WB result, preferring the younger producer. Loads become available to EX from WB. An immediate load-use dependency therefore holds IF and ID for one cycle and inserts a bubble in EX. Store data, address operands, and branch comparisons obey the same source rules.

Conditional branches resolve in EX. The always-not-taken policy predicts fall-through. The backward-taken policy predicts negative-displacement branches taken and others fall-through. The 2-bit policy uses a per-PC saturating counter, with states 0 and 1 predicting fall-through and 2 and 3 predicting taken. New counters start at 1 and update on resolved conditional branches. A direct `jal` predicts its encoded target in all policies.

A different next PC from the prediction squashes younger ID and IF entries and places the corrected target in IF on the next cycle. The **Redirects** metric counts these target corrections. For a branch whose taken and fall-through addresses are identical, a wrong direction guess does not redirect. Older faults discard younger work before it can commit. Speculative bad fetches and instructions behind a redirect can be squashed before their faults become architectural.

Instruction and data memory each complete in one stage. There is no cache, variable memory latency, multi-issue, out-of-order execution, or pipeline overlap between different runs.

## Agreement checks

The interpreter consumes the encoded words, decodes them with its own arithmetic field extraction, and executes them using BigInt arithmetic and a distinct memory representation. It contains no pipeline stages or prediction logic. Latchcourse compares the stop reason and PC, all registers, nonzero data words, and each retired instruction and its architectural effects.

Programs are limited to 128 instructions and 16,384 source characters. Runs stop after 256 retirements or at the 2,500-cycle guard. Identically bounded running loops are comparable at the same architectural retirement prefix.

## References

- [RISC-V RV32I specification](https://docs.riscv.org/reference/isa/unpriv/rv32.html)
- [RISC-V instruction encoding tables](https://docs.riscv.org/reference/isa/unpriv/rv-32-64g.html)
- [University of San Francisco five-stage pipeline and hazard notes](https://cs315-f25.cs.usfca.edu/lectures/15-cs315-2025-11-25-processor-pipeline-hazards/)
- [Louisiana State University branch predictor notes](https://www.ece.lsu.edu/ee4720/2026/lsli12.pdf#page=16)
