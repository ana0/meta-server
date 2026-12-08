// Preloaded into the API child process (node -r) to freeze the clock, so
// timestamps, signatures over them and generated metadata are deterministic.
// Only the wall clock is frozen; timers (setTimeout etc.) are unaffected.

const FROZEN = Number(process.env.TEST_FROZEN_NOW);

if (Number.isFinite(FROZEN)) {
  const RealDate = Date;

  class FrozenDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(FROZEN);
      else super(...args);
    }

    static now() {
      return FROZEN;
    }
  }

  global.Date = FrozenDate;
}
