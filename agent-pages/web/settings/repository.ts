/** Shows which repository the first group is about. The server names none where it has none to set, and says so in the page from the start. */
export function showRepository(name?: string) {
  const label = document.getElementById('repository-name');
  if (label) label.textContent = name ? `: ${name}` : '';
  document.documentElement.toggleAttribute('data-no-repository', !name);
}
