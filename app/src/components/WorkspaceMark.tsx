import './workspace-gold.css';

const marks = {
  admin: 'M12 3l8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6z M8 12l3 3 5-6',
  wallet: 'M4 7h15a2 2 0 0 1 2 2v10H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12v3 M21 11h-5a2 2 0 0 0 0 4h5',
  club: 'M3 7l5 4 4-7 4 7 5-4-2 10H5L3 7zm3 13h12',
  studio: 'M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4M5 15l4 4M4 4v6M1 7h6',
  market: 'M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0M5 13v7h14v-7M10 20v-5h4v5',
};

export function WorkspaceMark({ name }: { name: keyof typeof marks }) {
  return <svg className="op-mark" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={marks[name]} />
  </svg>;
}
