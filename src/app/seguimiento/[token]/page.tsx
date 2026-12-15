import type { Metadata } from 'next';
import { PublicTrackingView } from '@/components/tracking/PublicTrackingView';

export const metadata: Metadata = {
  title: 'Seguimiento de Parte · VistaSatPRO',
  description: 'Consulta en tiempo real el estado de tu parte técnico o instalación.',
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default async function PublicTrackingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <PublicTrackingView token={token} />;
}
