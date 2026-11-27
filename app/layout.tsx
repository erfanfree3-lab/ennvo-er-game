import type {Metadata} from 'next';
import './globals.css'; // Global styles

export const metadata: Metadata = {
  title: 'ANILLO CERO',
  description: 'Dieciséis androides. Un anillo que se cierra. Solo uno queda en pie. Juego 3D Battle Royale.',
  openGraph: {
    title: 'ANILLO CERO',
    description: 'Dieciséis androides. Un anillo que se cierra. Solo uno queda en pie. Juego 3D Battle Royale.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ANILLO CERO',
    description: 'Dieciséis androides. Un anillo que se cierra. Solo uno queda en pie. Juego 3D Battle Royale.',
  },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en">
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
