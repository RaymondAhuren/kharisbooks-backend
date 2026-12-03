
import { NextResponse } from "next/server";
import { Redis } from "@upstash/redis";

export async function GET() {
  try {
    const redis = Redis.fromEnv();

    const result = await redis.ping();

    return NextResponse.json({
      success: true,
      message: "Redis connection successful.",
      result,
    });
  } catch (error) {
    console.error("Redis connection error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Redis connection failed.",
      },
      { status: 500 }
    );
  }
}
