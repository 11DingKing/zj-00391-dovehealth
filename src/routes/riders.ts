import { Router, Request, Response } from "express";
import { RiderService } from "../services/riderService";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  try {
    const { name } = req.query;
    const riders = RiderService.getAll(name as string | undefined);
    res.json({ success: true, data: riders });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/:id", (req: Request, res: Response) => {
  try {
    const rider = RiderService.getById(req.params.id);
    if (!rider) {
      return res.status(404).json({ success: false, error: "Rider not found" });
    }
    res.json({ success: true, data: rider });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post("/", (req: Request, res: Response) => {
  try {
    const { name, phone, age, gender, max_heart_rate, resting_heart_rate } =
      req.body;
    if (!name) {
      return res
        .status(400)
        .json({ success: false, error: "Name is required" });
    }
    const rider = RiderService.create({
      name,
      phone,
      age,
      gender,
      max_heart_rate,
      resting_heart_rate,
    });
    res.status(201).json({ success: true, data: rider });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put("/:id", (req: Request, res: Response) => {
  try {
    const rider = RiderService.update(req.params.id, req.body);
    if (!rider) {
      return res.status(404).json({ success: false, error: "Rider not found" });
    }
    res.json({ success: true, data: rider });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.delete("/:id", (req: Request, res: Response) => {
  try {
    const deleted = RiderService.delete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, error: "Rider not found" });
    }
    res.json({ success: true, message: "Rider deleted" });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
