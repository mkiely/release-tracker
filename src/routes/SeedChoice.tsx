import type { AwaitingSeed } from '../types';
import { useSeedChoiceView } from '../hooks/useSeedChoiceView';
import { SeedChoiceView } from '../views/SeedChoiceView';

export function SeedChoice({ awaiting }: { awaiting: AwaitingSeed }) {
  return <SeedChoiceView {...useSeedChoiceView(awaiting)} />;
}
