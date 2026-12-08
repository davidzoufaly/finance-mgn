import { createFileRoute } from '@tanstack/react-router';
import { SpendingView, validateSpendingSearch } from '../components/spending/SpendingView';

export const Route = createFileRoute('/vydaje')({
  validateSearch: validateSpendingSearch,
  component: () => <SpendingView kind="expense" />,
});
