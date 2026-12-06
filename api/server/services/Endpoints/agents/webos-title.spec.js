const webosTitle = require('./webos-title');

describe('WebOS chat titles', () => {
  test.each([
    ['hi!', 'Greeting'],
    ['Please create a penguin field report.', 'Penguin field report'],
    [
      'Can you draft a short letter about the school fundraiser?',
      'Short letter about the school fundraiser',
    ],
    ['¿Cómo nadan los pingüinos?', '¿Cómo nadan los pingüinos'],
    ['   ', undefined],
  ])('derives a title from %j', (text, title) => {
    expect(webosTitle(text)).toBe(title);
  });

  it('keeps personal addresses and URLs out of the label', () => {
    const title = webosTitle('Rewrite the note to me@example.com\nabout https://example.com/path');
    expect(title).toBe('Rewrite the note to an email address about a link');
  });

  it('limits the display width without splitting graphemes', () => {
    expect(webosTitle('👩🏽‍🔬'.repeat(80))).toBe('👩🏽‍🔬'.repeat(63) + '…');
  });
});
