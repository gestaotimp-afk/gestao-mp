import { useEffect } from 'react';
import MVideoApp from '../mvideo/MVideoApp';
import { stopEmbeddedGo2Rtc } from '../mvideo/utils/mvideoEmbeddedBridge';

export function MVideoSecurityView() {
  useEffect(() => {
    return () => {
      // Ao sair do menu MVideo Security, encerra apenas o motor go2rtc mantendo o Meri Pobo TI aberto
      void stopEmbeddedGo2Rtc();
    };
  }, []);

  return (
    <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-[#2c3035]">
      <MVideoApp />
    </div>
  );
}
