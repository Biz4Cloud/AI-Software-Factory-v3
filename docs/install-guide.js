// Copy buttons and the mark on the section being read. The guide is complete without this file.
for (const box of document.querySelectorAll('.code[data-copy]')) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = box.dataset.copy;
  button.addEventListener('click', async () => {
    const code = box.querySelector('pre');
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      button.textContent = box.dataset.copied;
      setTimeout(() => { button.textContent = box.dataset.copy; }, 1600);
    } catch {
      getSelection().selectAllChildren(code);
    }
  });
  box.firstElementChild.append(button);
}
const links = new Map([...document.querySelectorAll('nav a')].map(a => [a.hash.slice(1), a]));
const sections = [...document.querySelectorAll('main > section')];
const mark = () => {
  const now = sections.findLast(s => s.getBoundingClientRect().top < innerHeight / 3) || sections[0];
  for (const [id, a] of links) id === now.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current');
};
addEventListener('scroll', mark, { passive: true });
mark();
