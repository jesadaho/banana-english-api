import { Module } from '@nestjs/common';
import { TurnLatencyService } from './turn-latency.service';

@Module({
  providers: [TurnLatencyService],
  exports: [TurnLatencyService],
})
export class TurnLatencyModule {}
