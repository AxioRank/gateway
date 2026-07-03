import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { GENESIS_PREV_HASH, receiptHash, type SignedReceipt } from "./receipt";

/**
 * The append-only, hash-chained receipt log: one signed receipt per JSONL line.
 * Each receipt embeds the sha256 of the PREVIOUS signed receipt (chain.prevReceiptHash)
 * with a monotonic seq, so the whole file is tamper-evident in a single linear
 * pass. A prev-hash chain, not a Merkle tree: it is the same trust primitive as
 * the hosted checkpoint chain and streams verifiable in O(n). Rotated at 50 MB.
 */

const MAX_LOG_BYTES = 50 * 1024 * 1024;

export class ReceiptLog {
  private readonly path: string;
  private seq: number;
  private prevHash: string;

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, "receipts.jsonl");
    const tail = this.readLast();
    this.seq = tail ? tail.chain.seq + 1 : 0;
    this.prevHash = tail ? receiptHash(tail) : GENESIS_PREV_HASH;
  }

  /** The next (seq, prevReceiptHash) a receipt should carry. */
  nextChain(): { seq: number; prevReceiptHash: string } {
    return { seq: this.seq, prevReceiptHash: this.prevHash };
  }

  /** Append a signed receipt and advance the chain head. */
  append(receipt: SignedReceipt): void {
    this.rotateIfNeeded();
    appendFileSync(this.path, JSON.stringify(receipt) + "\n");
    this.seq = receipt.chain.seq + 1;
    this.prevHash = receiptHash(receipt);
  }

  /** Look up a receipt by id (linear scan; the log is small and demo/support-only). */
  find(id: string): SignedReceipt | null {
    if (!existsSync(this.path)) return null;
    for (const line of readFileSync(this.path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as SignedReceipt;
        if (r.id === id) return r;
      } catch {
        // skip a torn line
      }
    }
    return null;
  }

  private readLast(): SignedReceipt | null {
    if (!existsSync(this.path)) return null;
    const lines = readFileSync(this.path, "utf8").split("\n").filter((l) => l.trim());
    const last = lines.at(-1);
    if (!last) return null;
    try {
      return JSON.parse(last) as SignedReceipt;
    } catch {
      return null;
    }
  }

  private rotateIfNeeded(): void {
    if (!existsSync(this.path)) return;
    if (statSync(this.path).size < MAX_LOG_BYTES) return;
    const stamp = this.prevHash.slice(0, 12);
    renameSync(this.path, join(this.dir, `receipts.${stamp}.jsonl`));
    // A fresh file continues the chain from the last hash (prevHash unchanged).
  }
}
