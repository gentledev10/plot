import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { renderWithApi } from '../../../test/render';
import { ReviewMarkdownEditor } from './ReviewMarkdownEditor';

it('keeps HTML inert, blocks unsafe links and never renders image requests', async () => {
  const value =
    '<script>alert(1)</script>\n\n<img src="https://tracker.test/raw" onerror="alert(1)">\n\n![Private diagram](https://tracker.test/pixel)\n\n![Data](data:image/png;base64,AAAA)\n\n[JS](javascript:alert%281%29) [Data](data:text/html,abc) [File](file:///etc/passwd) [Custom](plot:secret) [Relative](./private) [HTTP](http://example.com) [Protocol](//example.com)\n\n[Safe](https://example.com/path) [Local](#section)';
  renderWithApi(<ReviewMarkdownEditor label="Review comment" value={value} readOnly />);
  await userEvent.click(screen.getByRole('button', { name: 'Preview Review comment' }));
  const region = screen.getByRole('region', { name: 'Markdown preview Review comment' });
  expect(region.querySelector('script, img, iframe, object, embed')).toBeNull();
  expect(region).toHaveTextContent('Private diagram');
  expect(region).toHaveTextContent('Images are not loaded in preview.');
  expect(within(region).getAllByRole('link')).toHaveLength(2);
  expect(within(region).getByRole('link', { name: 'Safe' })).toHaveAttribute('target', '_blank');
  expect(within(region).getByRole('link', { name: 'Safe' })).toHaveAttribute(
    'rel',
    'noopener noreferrer',
  );
  expect(within(region).getByRole('link', { name: 'Local' })).toHaveAttribute('href', '#section');
});

it('renders GFM and preserves the same textarea, selection, attributes and raw value on return', async () => {
  const value =
    '# Heading\n\n**Bold** *emphasis* ~~old~~ `inline`\n\n> Quote\n\n- [x] Done\n- [ ] Pending\n\n| Name | Value |\n| --- | --- |\n| Cell | Content |\n\n```ts\nconst safe = true;\n```';
  const change = vi.fn();
  renderWithApi(
    <ReviewMarkdownEditor
      label="Review comment"
      value={value}
      onChange={change}
      maxLength={65536}
      aria-describedby="hint"
      data-new-comment="true"
    />,
  );
  const input = screen.getByRole('textbox', { name: 'Review comment' }) as HTMLTextAreaElement;
  input.setSelectionRange(3, 7);
  await userEvent.click(screen.getByRole('button', { name: 'Preview Review comment' }));
  const region = screen.getByRole('region', { name: 'Markdown preview Review comment' });
  expect(within(region).getByRole('heading', { name: 'Heading' })).toBeInTheDocument();
  expect(region.querySelector('strong')).toHaveTextContent('Bold');
  expect(region.querySelector('em')).toHaveTextContent('emphasis');
  expect(region.querySelector('del')).toHaveTextContent('old');
  expect(region.querySelector('blockquote')).toHaveTextContent('Quote');
  expect(within(region).getAllByRole('checkbox')).toHaveLength(2);
  expect(within(region).getAllByRole('checkbox')[0]).toBeDisabled();
  expect(within(region).getByRole('table')).toHaveTextContent('Cell');
  expect(region.querySelector('pre code')).toHaveTextContent('const safe = true;');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Write Review comment' }));
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue(value);
  expect(input.selectionStart).toBe(3);
  expect(input.selectionEnd).toBe(7);
  expect(input).toHaveAttribute('maxlength', '65536');
  expect(input).toHaveAttribute('aria-describedby', 'hint');
  expect(input).toHaveAttribute('data-new-comment', 'true');
  expect(change).not.toHaveBeenCalled();
});

it('shows an empty preview hint without editing the draft', async () => {
  const change = vi.fn();
  renderWithApi(<ReviewMarkdownEditor label="Review comment" value="  " onChange={change} />);
  await userEvent.click(screen.getByRole('button', { name: 'Preview Review comment' }));
  expect(screen.getByRole('region')).toHaveTextContent('Nothing to preview yet.');
  expect(change).not.toHaveBeenCalled();
});

it('forwards disabled state to editing and mode controls', () => {
  renderWithApi(<ReviewMarkdownEditor label="Review comment" value="Draft" disabled />);
  expect(screen.getByRole('textbox')).toBeDisabled();
  for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
});
