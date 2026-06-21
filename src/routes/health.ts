import { Router, Request, Response } from "express";
import { HealthRecordService } from "../services/healthRecordService";
import { RecoveryService } from "../services/recoveryService";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  try {
    const { limit } = req.query;
    const records = HealthRecordService.getAll(
      limit ? parseInt(limit as string) : undefined,
    );
    res.json({ success: true, data: records });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/:id", (req: Request, res: Response) => {
  try {
    const record = HealthRecordService.getById(req.params.id);
    if (!record) {
      return res
        .status(404)
        .json({ success: false, error: "Health record not found" });
    }
    res.json({ success: true, data: record });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/rider/:riderId", (req: Request, res: Response) => {
  try {
    const { limit, include_recovery } = req.query;
    const records = HealthRecordService.getByRider(
      req.params.riderId,
      limit ? parseInt(limit as string) : undefined,
    );

    let data: any = { records };

    if (include_recovery === "true") {
      const latestRecovery = RecoveryService.getLatestByRider(
        req.params.riderId,
      );
      if (latestRecovery) {
        data.latest_recovery_suggestion = {
          ...latestRecovery,
          scores: JSON.parse(latestRecovery.scores),
        };
      }
    }

    res.json({ success: true, data });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/vehicle/:vehicleId", (req: Request, res: Response) => {
  try {
    const { limit } = req.query;
    const records = HealthRecordService.getByVehicle(
      req.params.vehicleId,
      limit ? parseInt(limit as string) : undefined,
    );
    res.json({ success: true, data: records });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post("/from-ride/:sessionId", (req: Request, res: Response) => {
  try {
    const record = HealthRecordService.createFromRide(req.params.sessionId);
    res.status(201).json({ success: true, data: record });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

export default router;
