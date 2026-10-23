import type { TypingStyle } from '../../core/settings';
import { LineStage } from './line-stage';
import type { Stage, StageHost } from './stage';
import { WordStage } from './word-stage';

/** The stage that draws and reads a typing style. */
export function createStage(style: TypingStyle, host: StageHost): Stage {
	switch (style) {
		case 'lines':
			return new LineStage(host);
		case 'words':
			return new WordStage(host, 'box');
		case 'race':
			return new WordStage(host, 'race');
	}
}
