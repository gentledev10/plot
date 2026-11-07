import { retryUnit } from '@shared/review-unit.fixture';
import { createTranslator } from '@shared/translations';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithApi } from '../../../test/render';
import { cachePreference } from '../../lib/preferences';
import { ReviewScope } from './ReviewScope';

const target = { host: 'github.com', owner: 'example', repo: 'app', number: 1 };
describe('visible reading scope list', () => {
  it.each(['all', 'remaining'])('keeps built-in scopes distinct from unit id %s', async (id) => {
    renderWithApi(
      <ReviewScope
        target={target}
        head="revision"
        units={[{ ...retryUnit(), id }]}
        remaining={['README.md']}
      />,
    );
    const list = screen.getByRole('navigation', { name: 'Reading scope' });
    const whole = within(list).getByRole('button', { name: 'View all' });
    expect(within(list).getAllByRole('button', { pressed: true })).toEqual([whole]);
    const unit = within(list).getByRole('button', { name: '1. Retry temporary failures' });
    await userEvent.click(unit);
    expect(within(list).getAllByRole('button', { pressed: true })).toEqual([unit]);
    const other = within(list).getByRole('button', { name: 'Other changed files (1)' });
    await userEvent.click(other);
    expect(within(list).getAllByRole('button', { pressed: true })).toEqual([other]);
  });
  it('localizes scope names and explains unsupported remaining activity', () => {
    const t = createTranslator('ko');
    expect(t('View all')).toBe('전체 보기');
    expect(t('Other changed files ({count})', { count: 3 })).toBe('기타 변경 파일 · 3개');
    expect(t('Reading scope')).toBe('읽기 범위');
    expect(
      t(
        'Questions and execution are not available for this scope. Choose View all or a reading unit to continue.',
      ),
    ).not.toContain('Questions');
  });
  it('renders Korean controls while retaining actual saved unit titles', async () => {
    cachePreference('languages', { app: 'ko', review: 'en' });
    const t = createTranslator('ko');
    renderWithApi(
      <ReviewScope
        target={target}
        head="revision"
        units={[retryUnit()]}
        remaining={['README.md']}
      />,
    );
    const list = screen.getByRole('navigation', { name: t('Reading scope') });
    expect(within(list).getByRole('button', { name: t('View all') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(
      within(list).getByRole('button', { name: t('Other changed files ({count})', { count: 1 }) }),
    );
    expect(within(list).getAllByRole('button', { pressed: true })).toHaveLength(1);
    expect(within(list).getByRole('button', { name: '1. Retry temporary failures' })).toBeVisible();
  });
  it('exposes every real unit as a keyboard-operable row without completion or direction marks', async () => {
    const user = userEvent.setup();
    const units = Array.from({ length: 24 }, (_, index) => ({
      ...retryUnit(),
      id: `unit-${index}`,
      title: `Purpose ${index + 1}`,
    }));
    renderWithApi(<ReviewScope target={target} head="revision" units={units} />);
    const list = screen.getByRole('navigation', { name: 'Reading scope' });
    expect(within(list).getAllByRole('button')).toHaveLength(25);
    expect(within(list).queryByRole('combobox')).not.toBeInTheDocument();
    expect(list).not.toHaveTextContent(/[✓✔→↗]/u);
    expect(
      within(list).queryByRole('button', { name: /Other changed files/ }),
    ).not.toBeInTheDocument();
    const last = within(list).getByRole('button', { name: '24. Purpose 24' });
    last.focus();
    await user.keyboard('{Enter}');
    expect(last).toHaveAttribute('aria-pressed', 'true');
    expect(within(list).getAllByRole('button', { pressed: true })).toEqual([last]);
    expect(last).toHaveTextContent(retryUnit().summary);
  });
});
