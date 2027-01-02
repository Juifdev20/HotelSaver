import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { EspacesController } from "./espaces.controller";
import { EspacesService } from "./espaces.service";

@Module({
  imports: [PrismaModule],
  controllers: [EspacesController],
  providers: [EspacesService],
  exports: [EspacesService],
})
export class EspacesModule {}
