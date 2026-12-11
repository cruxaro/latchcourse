export const examples = {
  loop: {
    title: 'Loop and load dependency',
    source: `addi x1, x0, 6
addi x2, x0, 0
loop: add x2, x2, x1
addi x1, x1, -1
bne x1, x0, loop
sw x2, 0(x0)
lw x3, 0(x0)
add x4, x3, x3    # load-use hazard
beq x4, x0, wrong
jal x5, done
wrong: sw x4, 4(x0)
done: ebreak`,
  },
  flush: {
    title: 'Wrong-path memory effects',
    source: `addi x1, x0, 9
beq x0, x0, safe
sw x1, 4(x0)      # wrong path
lw x2, 2(x0)      # wrong path would trap
safe: sw x1, 0(x0)
lw x3, 0(x0)
addi x4, x3, -1
ebreak`,
  },
  dependencies: {
    title: 'Forwarding priority',
    source: `addi x1, x0, 7
addi x1, x1, 5
add x2, x1, x1
sw x2, 12(x0)
lw x3, 12(x0)
xor x4, x3, x1
add x0, x2, x3
ebreak`,
  },
  fault: {
    title: 'Precise load fault',
    source: `addi x1, x0, 23
sw x1, 0(x0)
lw x2, 2(x0)    # misaligned
sw x1, 4(x0)    # younger store
addi x3, x0, 2
ebreak`,
  },
};
