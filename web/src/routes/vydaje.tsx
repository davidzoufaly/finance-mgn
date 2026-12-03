import { createFileRoute } from '@tanstack/react-router';
import { PlanReality } from '../components/PlanReality';

export const Route = createFileRoute('/vydaje')({
  component: () => <PlanReality kind="expense" title="Výdaje · plán a realita" />,
});
