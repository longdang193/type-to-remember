import { describe, expect, it } from 'vitest';
import { codePointOffsetToUtf16, failedProvenance, isValidProvenance } from './provenance';

describe('provenance contracts', () => {
	it('converts feedback code-point offsets to UTF-16 slice offsets', () => {
		expect(codePointOffsetToUtf16('a🎉é', 0)).toBe(0);
		expect(codePointOffsetToUtf16('a🎉é', 2)).toBe(3);
		expect(codePointOffsetToUtf16('a🎉é', 3)).toBe(4);
		expect(() => codePointOffsetToUtf16('a🎉é', 4)).toThrow(RangeError);
	});

	it('validates ordered spans and permits repeated source text as separate occurrences', () => {
		const map = {
			status: 'mapped' as const,
			spans: [
				{ practiceStart: 0, practiceEnd: 3, feedbackStart: 0, feedbackEnd: 3, sourceStart: 4, sourceEnd: 7, block: { occurrence: 0, kind: 'paragraph' as const } },
				{ practiceStart: 3, practiceEnd: 6, feedbackStart: 3, feedbackEnd: 6, sourceStart: 12, sourceEnd: 15, block: { occurrence: 1, kind: 'paragraph' as const } },
			],
		};
		expect(isValidProvenance(map, 6)).toBe(true);
		expect(isValidProvenance({ ...map, spans: [...map.spans].reverse() }, 6)).toBe(false);
	});

	it('marks synthetic separators and failed mapping explicitly', () => {
		const mapped = {
			status: 'mapped' as const,
			spans: [{ practiceStart: 1, practiceEnd: 2, feedbackStart: 1, feedbackEnd: 2, sourceStart: 2, sourceEnd: 2, block: { occurrence: 0, kind: 'paragraph' as const }, synthetic: true }],
		};
		expect(isValidProvenance(mapped, 3)).toBe(true);
		expect(failedProvenance('normalization boundary is ambiguous')).toEqual({ status: 'failed', spans: [], failure: 'normalization boundary is ambiguous' });
	});
});
