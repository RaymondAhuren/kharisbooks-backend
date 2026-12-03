
import { PutBucketCorsCommand } from "@aws-sdk/client-s3";

import s3Client, {
  B2_BUCKET_NAME,
} from "../lib/storage/b2.js";

const allowedOrigins = [
  // Computer
  "http://localhost:3000",
  "http://127.0.0.1:3000",

  // Phone connected to the same Wi-Fi network
  "http://172.20.10.4:3000",
];

try {
  await s3Client.send(
    new PutBucketCorsCommand({
      Bucket: B2_BUCKET_NAME,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: allowedOrigins,
            AllowedMethods: ["PUT"],
            AllowedHeaders: ["content-type"],
            ExposeHeaders: ["etag"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    })
  );

  console.log("CORS configured successfully.");
  console.log("Allowed origins:", allowedOrigins);
} catch (error) {
  console.error("CORS configuration failed:", error);
  process.exitCode = 1;
}
