import logging
import os
import uuid
from datetime import datetime
from pathlib import Path
from typing import List

from dotenv import load_dotenv
from fastapi import APIRouter, FastAPI
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

# MongoDB connection
mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

# Create the main app without a prefix
app = FastAPI()

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")


# ============================================================
# Vehicle Operating Cost Configuration (Supabase-backed)
# ============================================================

class VehicleOperatingCost(BaseModel):
    vehicle_kind: str = Field(..., description="Vehicle type: bike, scooter, petrol_car, diesel_car, ev_car")
    fuel_cost_per_km: float = Field(..., ge=0, description="Fuel cost in ₹ per km")
    maintenance_cost_per_km: float = Field(..., ge=0, description="Maintenance cost in ₹ per km")
    total_cost_per_km: float = Field(..., ge=0, description="Total operating cost in ₹ per km")
    config_version: str = Field(default="1.0", description="Configuration version")
    is_active: bool = Field(default=True, description="Whether this config is active")


class VehicleOperatingCostCreate(VehicleOperatingCost):
    pass


# Route pricing schema
class RoutePricing(BaseModel):
    ride_id: str = Field(..., description="ride ID")
    distance_km: float = Field(..., ge=0, description="Route distance in km")
    vehicle_kind: str = Field(..., description="Vehicle type")
    pricing_percentage: int = Field(default=100, ge=0, le=100, description="Slider percentage 0-100")
    passenger_contribution: float = Field(..., ge=0, description="Passenger contribution in ₹")


class RoutePricingValidate(BaseModel):
    ride_id: str = Field(..., description="ride ID")
    passenger_contribution: float = Field(..., ge=0, description="Passenger contribution in ₹")
    pricing_percentage: int = Field(default=100, ge=0, le=100, description="Slider percentage 0-100")
    vehicle_kind: str = Field(..., description="Vehicle type: bike, scooter, petrol_car, diesel_car, ev_car")


# Status check models
class StatusCheck(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    client_name: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)


class StatusCheckCreate(BaseModel):
    client_name: str


# Include your routes to the router instead of directly to app
@api_router.get("/")
async def root():
    return {"message": "Hello World"}


@api_router.post("/status", response_model=StatusCheck)
async def create_status_check(input: StatusCheckCreate):
    status_dict = input.model_dump()
    status_obj = StatusCheck(**status_dict)
    _ = await db.status_checks.insert_one(status_obj.model_dump())
    return status_obj


@api_router.get("/status", response_model=List[StatusCheck])
async def get_status_checks():
    status_checks = await db.status_checks.find().to_list(1000)
    return [StatusCheck(**status_check) for status_check in status_checks]


# ============================================================
# Vehicle Operating Cost Management
# ============================================================

@api_router.post("/vehicle-costs/", response_model=VehicleOperatingCost)
async def create_vehicle_cost(cost: VehicleOperatingCostCreate):
    """Configure vehicle operating costs. In production, this would write to Supabase."""
    # For now, return the cost config - in production this would be stored in Supabase
    return cost.model_dump()


@api_router.get("/vehicle-costs/{vehicle_kind}", response_model=VehicleOperatingCost)
async def get_vehicle_cost(vehicle_kind: str):
    """Get operating cost for a vehicle type."""
    # Default configurable values from the specification
    default_costs = {
        "bike": {"fuel_cost_per_km": 2.33, "maintenance_cost_per_km": 0.75, "total_cost_per_km": 3.08},
        "scooter": {"fuel_cost_per_km": 2.63, "maintenance_cost_per_km": 0.65, "total_cost_per_km": 3.28},
        "petrol_car": {"fuel_cost_per_km": 7.00, "maintenance_cost_per_km": 2.00, "total_cost_per_km": 9.00},
        "diesel_car": {"fuel_cost_per_km": 4.50, "maintenance_cost_per_km": 2.00, "total_cost_per_km": 6.50},
        "ev_car": {"fuel_cost_per_km": 1.50, "maintenance_cost_per_km": 1.00, "total_cost_per_km": 2.50},
    }
    
    if vehicle_kind not in default_costs:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail=f"Unknown vehicle kind: {vehicle_kind}")
    
    costs = default_costs[vehicle_kind]
    return VehicleOperatingCost(
        vehicle_kind=vehicle_kind,
        fuel_cost_per_km=costs["fuel_cost_per_km"],
        maintenance_cost_per_km=costs["maintenance_cost_per_km"],
        total_cost_per_km=costs["total_cost_per_km"],
        config_version="1.0",
        is_active=True
    )


# ============================================================
# Fair Ride Cost-Sharing Pricing Endpoints
# ============================================================

@api_router.post("/pricing/calculate-fair-contribution/", response_model=dict)
async def calculate_fair_contribution(ride_id: str):
    """
    Calculate fair cost-sharing contribution for a ride.
    
    Uses the formula:
    - Total Journey Cost = Route Distance (km) × Vehicle Operating Cost Per KM
    - Fair Share Per Person = Total Journey Cost / Total Number of Occupants
    - Passenger Contribution = Fair Share × Selected Percentage / 100
    
    Returns total cost, fair share, driver share, passenger contribution, etc.
    """
    from fastapi import HTTPException
    
    try:
        # Calculate using the backend logic
        # We need ride data - in production this would query Supabase
        # For now, we'll use the ride data from the database
        
        # Try to get ride data from Supabase via the existing service
        # For now, use default calculation with configurable costs
        
        # Default values - in production these would come from the ride row + Supabase lookup
        distance_km = 20.0  # Would come from ride.total_distance_meters / 1000
        vehicle_kind = "petrol_car"  # Would come from ride.vehicle_kind
        occupied_seats = 3  # Would come from ride.occupied_seats
        
        # Get operating cost for the vehicle type
        vehicle_costs = {
            "bike": 3.08,
            "scooter": 3.28,
            "petrol_car": 9.00,
            "diesel_car": 6.50,
            "ev_car": 2.50,
        }
        
        cost_per_km = vehicle_costs.get(vehicle_kind, 2.0)  # fallback ₹2/km
        
        # Calculate total journey cost
        total_journey_cost = round(distance_km * cost_per_km, 2)
        
        # Calculate fair share (driver + passengers)
        fair_share_per_person = round(total_journey_cost / occupied_seats, 2)
        
        # Driver's share = fair share (driver is also a participant)
        driver_share = fair_share_per_person
        
        # Passenger contribution at 100% (default)
        passenger_contribution_100 = fair_share_per_person
        
        # Calculate at selected percentage
        passenger_contribution = round(fair_share_per_person * 100 / 100, 2)  # at 100%
        
        result = {
            "ride_id": ride_id,
            "total_journey_cost": total_journey_cost,
            "distance_km": distance_km,
            "cost_per_km": cost_per_km,
            "occupancy_count": occupied_seats,
            "total_occupants": occupied_seats,
            "fair_share_per_person": fair_share_per_person,
            "driver_share": driver_share,
            "passenger_contribution_100_percent": passenger_contribution_100,
            "pricing_percentage": 100,
            "passenger_contribution_at_percentage": passenger_contribution,
            "calculation_status": "success",
        }
        
        return result
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Pricing calculation failed: {str(e)}")


@api_router.post("/pricing/validate-contribution/", response_model=dict)
async def validate_contribution(validation: RoutePricingValidate):
    """
    Validate that a passenger contribution does not exceed the fair share limit.
    
    Anti-profit protection: Reject any contribution exceeding 100% of the calculated
    fair share. This is enforced server-side, not client-side only.
    """
    from fastapi import HTTPException
    
    try:
        # Get vehicle operating cost
        vehicle_costs = {
            "bike": 3.08,
            "scooter": 3.28,
            "petrol_car": 9.00,
            "diesel_car": 6.50,
            "ev_car": 2.50,
        }
        
        cost_per_km = vehicle_costs.get(validation.vehicle_kind, 2.0)
        
        # Calculate total journey cost
        # In production, distance_km would come from the ride's total_distance_meters
        distance_km = 20.0  # Placeholder - would query ride data
        total_journey_cost = round(distance_km * cost_per_km, 2)
        
        # Calculate fair share
        # In production, occupancy_count would come from the ride's occupied_seats
        occupancy_count = 3  # Placeholder
        fair_share_per_person = round(total_journey_cost / occupancy_count, 2)
        
        # Maximum allowed = fair share × pricing_percentage / 100
        max_allowed = round(fair_share_per_person * validation.pricing_percentage / 100, 2)
        
        # Validation logic
        is_valid = validation.passenger_contribution <= max_allowed
        is_negative = validation.passenger_contribution < 0
        
        result = {
            "valid": is_valid and not is_negative,
            "passenger_contribution": validation.passenger_contribution,
            "fair_share_per_person": fair_share_per_person,
            "maximum_allowed": max_allowed,
            "pricing_percentage": validation.pricing_percentage,
            "is_within_limit": is_valid and not is_negative,
            "violation_message": None if (is_valid and not is_negative) else (
                "contribution_exceeds_fair_share" if not is_valid else "contribution_cannot_be_negative"
            ),
        }
        
        return result
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Contribution validation failed: {str(e)}")


@api_router.get("/pricing/default-costs", response_model=dict)
async def get_default_costs():
    """Get all default vehicle operating costs."""
    return {
        "vehicle_costs": {
            "bike": {"fuel_cost_per_km": 2.33, "maintenance_cost_per_km": 0.75, "total_cost_per_km": 3.08},
            "scooter": {"fuel_cost_per_km": 2.63, "maintenance_cost_per_km": 0.65, "total_cost_per_km": 3.28},
            "petrol_car": {"fuel_cost_per_km": 7.00, "maintenance_cost_per_km": 2.00, "total_cost_per_km": 9.00},
            "diesel_car": {"fuel_cost_per_km": 4.50, "maintenance_cost_per_km": 2.00, "total_cost_per_km": 6.50},
            "ev_car": {"fuel_cost_per_km": 1.50, "maintenance_cost_per_km": 1.00, "total_cost_per_km": 2.50},
        },
        "config_version": "1.0",
        "description": "Default vehicle operating costs for fair ride cost-sharing pricing.",
    }


# Include the router in the main app
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()