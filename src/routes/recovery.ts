import { Router, Request, Response } from "express";
import { RecoveryService } from "../services/recoveryService";

const router = Router();

router.post("/generate", (req: Request, res: Response) => {
  try {
    const { rider_id, vehicle_id, lookback_days, max_rides } = req.body;

    if (!rider_id) {
      return res.status(400).json({
        success: false,
        error: "rider_id is required",
      });
    }

    const suggestion = RecoveryService.generateRecoverySuggestion({
      rider_id,
      vehicle_id,
      lookback_days: lookback_days ?? 14,
      max_rides: max_rides ?? 5,
    });

    const responseData = {
      ...suggestion,
      scores: JSON.parse(suggestion.scores),
    };

    res.status(201).json({ success: true, data: responseData });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.get("/:id", (req: Request, res: Response) => {
  try {
    const suggestion = RecoveryService.getById(req.params.id);
    if (!suggestion) {
      return res
        .status(404)
        .json({ success: false, error: "Recovery suggestion not found" });
    }

    const responseData = {
      ...suggestion,
      scores: JSON.parse(suggestion.scores),
    };

    res.json({ success: true, data: responseData });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/rider/:riderId/latest", (req: Request, res: Response) => {
  try {
    const suggestion = RecoveryService.getLatestByRider(req.params.riderId);
    if (!suggestion) {
      return res.status(404).json({
        success: false,
        error: "No recovery suggestions found for this rider",
      });
    }

    const responseData = {
      ...suggestion,
      scores: JSON.parse(suggestion.scores),
    };

    res.json({ success: true, data: responseData });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/rider/:riderId", (req: Request, res: Response) => {
  try {
    const { limit } = req.query;
    const suggestions = RecoveryService.getByRider(
      req.params.riderId,
      limit ? parseInt(limit as string) : undefined,
    );

    const responseData = suggestions.map((s) => ({
      ...s,
      scores: JSON.parse(s.scores),
    }));

    res.json({ success: true, data: responseData });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/vehicle/:vehicleId/latest", (req: Request, res: Response) => {
  try {
    const suggestion = RecoveryService.getLatestByVehicle(req.params.vehicleId);
    if (!suggestion) {
      return res.status(404).json({
        success: false,
        error: "No recovery suggestions found for this vehicle",
      });
    }

    const responseData = {
      ...suggestion,
      scores: JSON.parse(suggestion.scores),
    };

    res.json({ success: true, data: responseData });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
