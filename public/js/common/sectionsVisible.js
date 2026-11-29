document.addEventListener('DOMContentLoaded', function () {
  const tabLinks = document.querySelectorAll('.menu_Links li');
  const sections = document.querySelectorAll('.sections section');

  const mode = document.body.dataset.mode;       // "add" | "edit"
  const context = document.body.dataset.context; // "company" | "branch" | ...

  // ➤ Τίτλοι ανά context/mode
  const TITLES = {
    company: {
      add:  'Εισαγωγή Νέας Εταιρείας',
      edit: 'Συντήρηση Στοιχείων Εταιρείας'
    },
    branch: {
      add:  'Εισαγωγή Νέου Υποκαταστήματος',
      edit: 'Συντήρηση Στοιχείων Υποκαταστημάτων'
    },
    legal_representative: {
      add:  'Εισαγωγή Νέου Νομίμου Εκπροσώπου',
      edit: 'Συντήρηση Στοιχείων Νομίμων Εκπροσώπων'
    },
    ergazomenoi: {
      add:  'Εισαγωγή Νέων Εργαζόμενων',
      edit: 'Συντήρηση Στοιχείων Εργαζόμενων'
    },
    // Προσθέτουμε κι άλλα context εδώ αν χρειαστεί...
  };

  const titleBase = (TITLES[context] && TITLES[context][mode]) || '';

  const getTabName = (el) => (el?.textContent || '').trim();
  const setVisibleTitle = (tabName) => {
    const visibleTitle = document.querySelector('.sections section.visible .sectionTitle');
    if (visibleTitle) visibleTitle.textContent = `${titleBase}${tabName ? ` (${tabName})` : ''}`;
  };

  // Select the first permitted tab; preserve positional matching with empty sections.
  const availableTabIndex = [...tabLinks].findIndex(link =>
    !link.classList.contains('disabled') && link.getAttribute('aria-disabled') !== 'true');
  sections.forEach((section, index) => section.classList.toggle('visible', index === availableTabIndex));
  tabLinks.forEach((link, index) => link.classList.toggle('active', index === availableTabIndex));
  setVisibleTitle(getTabName(tabLinks[availableTabIndex]));

  // ➤ Click switching
  tabLinks.forEach((link, index) => {
    link.addEventListener('click', (event) => {
      if (link.classList.contains('disabled') || link.getAttribute('aria-disabled') === 'true') {
        event.preventDefault();
        return;
      }
      // Tabs
      tabLinks.forEach(l => l.classList.remove('active'));
      link.classList.add('active');

      // Sections
      sections.forEach(section => section.classList.remove('visible'));
      if (sections[index]) sections[index].classList.add('visible');

      // Τίτλος μόνο στο ορατό section
      setVisibleTitle(getTabName(link));
    });
  });
});

