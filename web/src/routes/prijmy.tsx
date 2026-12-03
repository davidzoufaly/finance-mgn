import { createFileRoute } from '@tanstack/react-router';
import { SpendingView, validateSpendingSearch } from '../components/spending/SpendingView';

export const Route = createFileRoute('/prijmy')({
  validateSearch: validateSpendingSearch,
  component: () => <SpendingView kind="income" />,
});
