import { Module } from '@nestjs/common';
import { SipDiagnostics } from './sip-diagnostics';

/** Провайдер без зависимостей: его импортируют и устройства, и домофония, цикла нет. */
@Module({
  providers: [SipDiagnostics],
  exports: [SipDiagnostics],
})
export class SipDiagnosticsModule {}
