'use client';

/** One-button desktop update control: check, download, then guarded restart. */

import { useState } from 'react';
import { Download, RefreshCw, Sparkles } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Button } from '@/components/ui/button';
import { useUpdateStatus } from '@/hooks/useUpdateStatus';
import { UpdateInstallGuardDialog } from '@/components/updates/UpdateInstallGuardDialog';

export default function UpdateBadge() {
  const { updateStatus, appVersion, isElectron, checkForUpdates, downloadUpdate, restartAndInstall } =
    useUpdateStatus();
  const [guardOpen, setGuardOpen] = useState(false);
  const t = useTranslations('update');
  const status = updateStatus?.status;

  if (!isElectron || status === 'store-managed' || status === 'linux-managed' || status === 'dev-mode') return null;

  const checking = status === 'checking';
  const available = status === 'available';
  const downloading = status === 'downloading';
  const ready = status === 'ready-to-install';

  const label = checking
    ? t('checking')
    : available
      ? t('downloadNow')
      : downloading
        ? t('downloadingBadge', { percent: Math.round(updateStatus?.percent || 0) })
        : ready
          ? t('restartNow')
          : t('checkNow');

  const handleClick = () => {
    if (available) {
      void downloadUpdate();
    } else if (ready) {
      setGuardOpen(true);
    } else if (!checking && !downloading) {
      checkForUpdates();
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="flex items-center gap-1.5 h-7 px-2"
        onClick={handleClick}
        disabled={checking || downloading}
        data-testid="desktop-update-button"
        aria-label={label}
      >
        {ready ? (
          <Sparkles size={12} />
        ) : available ? (
          <Download size={12} />
        ) : (
          <RefreshCw size={12} className={checking ? 'animate-spin' : undefined} />
        )}
        <span className="text-xs font-medium">{label}</span>
      </Button>
      <UpdateInstallGuardDialog
        open={guardOpen}
        onCancel={() => setGuardOpen(false)}
        onRequestRestart={(pin) => restartAndInstall(pin)}
      />
      <span className="sr-only">{t('currentVersion', { version: appVersion })}</span>
    </>
  );
}
