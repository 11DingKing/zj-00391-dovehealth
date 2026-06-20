import { Router, Request, Response } from "express";
import { StatsService } from "../services/statsService";

const router = Router();

router.get("/overall", (req: Request, res: Response) => {
  try {
    const stats = StatsService.getOverallStats();
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/models", (req: Request, res: Response) => {
  try {
    const stats = StatsService.getModelStats();
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/models/:model", (req: Request, res: Response) => {
  try {
    const stats = StatsService.getModelStatsByName(req.params.model);
    if (!stats) {
      return res.status(404).json({ success: false, error: "Model not found" });
    }
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/rider/:riderId", (req: Request, res: Response) => {
  try {
    const stats = StatsService.getRiderStats(req.params.riderId);
    res.json({ success: true, data: stats });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/active-riders", (req: Request, res: Response) => {
  try {
    const { days } = req.query;
    const daysNum = days ? parseInt(days as string) : 30;
    const count = StatsService.getActiveRiders(daysNum);
    res.json({ success: true, data: { active_riders: count, days: daysNum } });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
