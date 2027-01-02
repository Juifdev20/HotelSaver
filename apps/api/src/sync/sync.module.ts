import { CreditsModule } from "../credits/credits.module";
import { ApprovisionnementModule } from "../approvisionnement/approvisionnement.module";
import { FermeturesModule } from "../fermetures/fermetures.module";
import { CaisseModule } from "../caisse/caisse.module";
import { ValidationsModule } from "../validations/validations.module";
import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { ChambresModule } from "../chambres/chambres.module";
import { ReservationsModule } from "../reservations/reservations.module";
import { ProduitsModule } from "../produits/produits.module";
import { StockModule } from "../stock/stock.module";
import { CafeteriaModule } from "../cafeteria/cafeteria.module";
import { DepensesModule } from "../depenses/depenses.module";
import { FacturesModule } from "../factures/factures.module";
import { ClientsModule } from "../clients/clients.module";
import { SyncController } from "./sync.controller";
import { SyncService } from "./sync.service";

@Module({
  imports: [PrismaModule, ChambresModule, ReservationsModule, ProduitsModule, StockModule, CafeteriaModule, DepensesModule, FacturesModule, ClientsModule, ApprovisionnementModule, FermeturesModule, CaisseModule, ValidationsModule, CreditsModule],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
