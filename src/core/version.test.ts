import { describe, expect, it } from 'vitest';
import { PIPELINE_VERSION } from './version';

describe('PIPELINE_VERSION', () => {
	it('is a positive integer', () => {
		expect(Number.isInteger(PIPELINE_VERSION)).toBe(true);
		expect(PIPELINE_VERSION).toBeGreaterThan(0);
	});
});
