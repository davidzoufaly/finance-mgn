import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';

/** "Today" for the math, fixed for the component's lifetime. Kept in one place so it is easy to fake. */
export const useToday = (): Date => useState(() => new Date())[0];

export const useYear = (): number => {
  const now = useToday();
  return useSearch({ from: '__root__' }).year ?? now.getFullYear();
};

export const useSetYear = () => {
  const navigate = useNavigate();
  return (year: number) => navigate({ to: '.', search: (s) => ({ ...s, year }) });
};
