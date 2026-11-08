import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderWithApi } from '../../../test/render';
import { useCommand } from '../keymap/KeymapProvider';
import { AddRepositoryPopover } from './AddRepositoryPopover';

function Commands({ toggle }: { toggle(): void }) {
  useCommand('view.toggleReview', toggle);
  return null;
}

it('owns shortcuts and composing Escape while the repository popover is open', async () => {
  const toggle = vi.fn();
  const close = vi.fn();
  renderWithApi(
    <>
      <Commands toggle={toggle} />
      <AddRepositoryPopover
        anchor={null}
        existing={[]}
        accountId="fixture"
        defaultHost="github.com"
        onAdd={() => {}}
        onClose={close}
      />
    </>,
  );
  const input = await screen.findByRole('textbox', { name: 'Repository to add' });
  fireEvent.keyDown(input, { key: '2', code: 'Digit2', metaKey: true });
  expect(toggle).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
});
