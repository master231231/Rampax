import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'META AI COMMAND CENTER',
  description: 'מחלקת שיווק, קריאייטיב ופרסום אוטונומית לנכסי Meta',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl" data-theme="dark">
      <body>{children}</body>
    </html>
  );
}
