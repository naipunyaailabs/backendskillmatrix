// Create the skillmatrix bucket on the local MinIO.
const { S3Client, CreateBucketCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');

const s3 = new S3Client({
  region: 'us-east-1',
  endpoint: 'http://localhost:9000',
  credentials: { accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' },
  forcePathStyle: true,
});

const Bucket = 'skillmatrix';

(async () => {
  try {
    await s3.send(new HeadBucketCommand({ Bucket }));
    console.log(`Bucket already exists: ${Bucket}`);
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket }));
    console.log(`Created bucket: ${Bucket}`);
  }
  process.exit(0);
})().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
