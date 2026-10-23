/** One key's record in a session: how often it was needed, how often it was wrong, and how fast it came. */
export interface KeyStat {
	/** The character that was needed, lower case. */
	key: string;
	strokes: number;
	errors: number;
	/** Average milliseconds since the keystroke before it, over the strokes that could be timed. */
	avgMs: number;
}
