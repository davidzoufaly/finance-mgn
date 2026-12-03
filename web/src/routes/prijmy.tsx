import { createFileRoute } from '@tanstack/react-router';
import { PlanReality } from '../components/PlanReality';

export const Route = createFileRoute('/prijmy')({
  component: () => <PlanReality kind="income" title="Příjmy · plán a realita" />,
});
