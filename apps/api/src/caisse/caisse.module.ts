import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { CaisseController } from "./caisse.controller";
import { CaisseService } from "./caisse.service";

@Module({
  imports: [PrismaModule],
  controllers: [CaisseController],
  providers: [CaisseService],
  exports: [CaisseService],
})
export class CaisseModule {}
