import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { Tristate } from '../src/components/Tristate';
import { ar } from '../src/messages/ar';

// QA-06 keyboard on web, and review M6: an arrow or Space with Alt/Ctrl/Meta belongs to the browser (Alt+← is
// «back»), so the radiogroup must neither take it nor change the selection.
let os: { restore(): void };
beforeEach(() => {
  os = jest.replaceProperty(Platform, 'OS', 'web');
});
afterEach(() => os.restore());

function key(name: string, mods: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) {
  return { key: name, ...mods, preventDefault: jest.fn() };
}

async function renderGroup() {
  const onChange = jest.fn();
  await render(<Tristate value="done" onChange={onChange} label="ورد القرآن" />);
  const done = screen.getByRole('radio', { name: ar.today.tristate.done });
  return { onChange, done };
}

test('a plain arrow moves and selects; Space selects (and both are taken from the browser)', async () => {
  const { onChange, done } = await renderGroup();
  const arrow = key('ArrowLeft');
  await fireEvent(done, 'keyDown', arrow);
  expect(onChange).toHaveBeenLastCalledWith('not_done');
  expect(arrow.preventDefault).toHaveBeenCalled();
  const space = key(' ');
  await fireEvent(done, 'keyDown', space);
  expect(onChange).toHaveBeenLastCalledWith('done');
  expect(space.preventDefault).toHaveBeenCalled();
});

test.each([
  ['Alt+ArrowLeft (browser back)', key('ArrowLeft', { altKey: true })],
  ['Alt+ArrowRight (browser forward)', key('ArrowRight', { altKey: true })],
  ['Ctrl+ArrowLeft', key('ArrowLeft', { ctrlKey: true })],
  ['Meta+ArrowRight', key('ArrowRight', { metaKey: true })],
  ['Ctrl+Space', key(' ', { ctrlKey: true })],
])('%s passes through: no selection change, no preventDefault', async (_name, event) => {
  const { onChange, done } = await renderGroup();
  await fireEvent(done, 'keyDown', event);
  expect(onChange).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();
});
