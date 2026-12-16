// What a browser's Downloads is handed.

/**
 * The name a file the app saved as `name` arrives under in this browser's Downloads. Every
 * browser keeps the name but WebKit on Linux, which CI runs: it writes `_` for each space.
 * Safari, on a Mac or an iPad, keeps the spaces.
 */
export function downloadedAs(name: string, browserName: string): string {
  return browserName === 'webkit' && process.platform === 'linux'
    ? name.replaceAll(' ', '_')
    : name;
}
