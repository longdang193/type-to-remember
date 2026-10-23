export interface SliceOptions {
	/** Work for at most this long before yielding to the UI. */
	budgetMs: number;
	/** Items handled per call to `work`. */
	batchSize: number;
	now(): number;
	/** Give the UI a turn (a zero-delay timeout in the app). */
	yieldNow(): Promise<void>;
	/** Called after each slice, so callers can publish progress once per slice. */
	onSlice?(): void;
	shouldStop?(): boolean;
}

/**
 * Drain a queue in short slices so a long job never blocks the interface. The queue is read from the
 * front on every turn, so callers can add urgent items at the front while it runs.
 */
export async function runSliced<T>(
	queue: T[],
	work: (batch: T[]) => Promise<void> | void,
	options: SliceOptions,
): Promise<void> {
	while (queue.length > 0 && !options.shouldStop?.()) {
		const start = options.now();
		while (queue.length > 0 && options.now() - start < options.budgetMs && !options.shouldStop?.()) {
			await work(queue.splice(0, options.batchSize));
		}
		options.onSlice?.();
		await options.yieldNow();
	}
	options.onSlice?.();
}
