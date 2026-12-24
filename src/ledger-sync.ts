export class LedgerSync<T> {
  private active = true;
  private pending = false;
  private loading = false;
  private revision = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly load: () => Promise<T>;
  private readonly blocked: () => boolean;
  private readonly apply: (value: T) => void;
  private readonly reportError: (error: unknown) => void;
  private readonly reportSuccess: () => void;

  constructor(
    load: () => Promise<T>,
    blocked: () => boolean,
    apply: (value: T) => void,
    reportError: (error: unknown) => void,
    reportSuccess: () => void,
  ) {
    this.load = load;
    this.blocked = blocked;
    this.apply = apply;
    this.reportError = reportError;
    this.reportSuccess = reportSuccess;
  }

  request(): void {
    if (!this.active) return;
    this.revision += 1;
    this.pending = true;
    this.resume();
  }

  resume(): void {
    if (!this.active || !this.pending || this.loading || this.blocked()) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    void this.refresh();
  }

  stop(): void {
    this.active = false;
    clearTimeout(this.retryTimer);
  }

  private async refresh(): Promise<void> {
    this.loading = true;
    this.pending = false;
    const revision = this.revision;
    let failed = false;
    try {
      const value = await this.load();
      if (!this.active) return;
      if (revision !== this.revision || this.blocked()) {
        this.pending = true;
      } else {
        this.apply(value);
        this.reportSuccess();
      }
    } catch (error) {
      if (!this.active) return;
      this.pending = true;
      failed = true;
      this.reportError(error);
      this.retryTimer = setTimeout(() => this.resume(), 15_000);
    } finally {
      this.loading = false;
      if (!failed) this.resume();
    }
  }
}
