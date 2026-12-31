import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { FournisseursController } from "./fournisseurs.controller";
import { FournisseursService } from "./fournisseurs.service";

@Module({
  imports: [PrismaModule],
  controllers: [FournisseursController],
  providers: [FournisseursService],
  exports: [FournisseursService],
})
export class FournisseursModule {}
