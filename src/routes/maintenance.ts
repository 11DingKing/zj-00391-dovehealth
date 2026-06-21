import { Router, Request, Response } from "express";
import { MaintenanceService } from "../services/maintenanceService";
import { RecoveryService } from "../services/recoveryService";

const router = Router();

router.post("/records", (req: Request, res: Response) => {
  try {
    const record = MaintenanceService.createRecord(req.body);
    res.status(201).json({ success: true, data: record });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.get("/records/vehicle/:vehicleId", (req: Request, res: Response) => {
  try {
    const records = MaintenanceService.getRecordsByVehicle(
      req.params.vehicleId,
    );
    res.json({ success: true, data: records });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/records/type/:type", (req: Request, res: Response) => {
  try {
    const records = MaintenanceService.getRecordsByType(req.params.type);
    res.json({ success: true, data: records });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/records/:id", (req: Request, res: Response) => {
  try {
    const record = MaintenanceService.getRecordById(req.params.id);
    if (!record) {
      return res
        .status(404)
        .json({ success: false, error: "Maintenance record not found" });
    }
    res.json({ success: true, data: record });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post("/alerts/check", (req: Request, res: Response) => {
  try {
    const alerts = MaintenanceService.checkAndCreateAlerts();
    res.json({ success: true, data: alerts, new_count: alerts.length });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/alerts", (req: Request, res: Response) => {
  try {
    const { vehicle_id, resolved } = req.query;
    const alerts = MaintenanceService.getAlerts(
      vehicle_id as string | undefined,
      resolved !== undefined ? resolved === "true" : undefined,
    );
    res.json({ success: true, data: alerts });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/vehicles/overdue", (req: Request, res: Response) => {
  try {
    const vehicles = MaintenanceService.getOverdueVehicles();
    res.json({ success: true, data: vehicles });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/vehicles/upcoming", (req: Request, res: Response) => {
  try {
    const { days } = req.query;
    const daysNum = days ? parseInt(days as string) : 7;
    const vehicles = MaintenanceService.getUpcomingMaintenance(daysNum);
    res.json({ success: true, data: vehicles });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post(
  "/alerts/vehicle/:vehicleId/resolve",
  (req: Request, res: Response) => {
    try {
      MaintenanceService.resolveAlerts(req.params.vehicleId);
      res.json({ success: true, message: "Alerts resolved" });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

router.get("/risk-stats", (req: Request, res: Response) => {
  try {
    const stats = RecoveryService.generateForAllVehicles();
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/risk-stats/vehicle/:vehicleId", (req: Request, res: Response) => {
  try {
    const stats = RecoveryService.getVehicleRiskStats(req.params.vehicleId);
    if (!stats) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get(
  "/vehicles/needs-early-maintenance",
  (req: Request, res: Response) => {
    try {
      const stats = RecoveryService.generateForAllVehicles();
      const needsMaintenance = stats.filter(
        (s) => s.needs_early_maintenance === 1 && s.high_risk_rate >= 40,
      );
      res.json({ success: true, data: needsMaintenance });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  },
);

export default router;
