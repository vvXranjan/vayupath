/**
 * Decides how much detail this device can draw. Too slow: draw fewer dots. If that does not
 * help, something else sets the pace, such as a battery saver, so full detail comes back.
 */
export class Pace {
  detail = 1;
  private readonly frames: number[] = [];
  private before: { ms: number; detail: number } | null = null;
  private settled = false;

  /** Tell it how long each frame took, in milliseconds. Returns the detail to use, 0.5 to 1. */
  frame(ms: number): number {
    if (this.settled) return this.detail;
    this.frames.push(ms);
    if (this.frames.length < 90) return this.detail;
    const usual = this.frames.sort((a, b) => a - b)[45];
    this.frames.length = 0;
    if (this.before && usual > this.before.ms * 0.9) {
      this.detail = this.before.detail;
      this.settled = true;
    } else if (usual > 21 && this.detail > 0.51) {
      this.before = { ms: usual, detail: this.detail };
      this.detail = Math.max(0.5, this.detail * 0.75);
    } else this.before = null;
    return this.detail;
  }
}
