const axios = require('axios');
const FormData = require('form-data');
const nodemailer = require('nodemailer');
const SqlModels = require('../models/sequelize');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

// Import the uploadToS3 function from the interviewService
const { uploadToS3 } = require('./interviewService');

const EXTERNAL_CHANNELS = ['naukri', 'linkedin', 'indeed'];

function normalizeChannelName(channel) {
  return String(channel || '').toLowerCase();
}

function buildChannelReference(channel, payload) {
  const prefix = String(channel || 'EXT').slice(0, 3).toUpperCase();
  const slug = String(payload?.title || 'job')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${slug}`.toUpperCase();
}

// Build the URL a "Share" action opens for a board channel. The thing being
// shared is always the REAL SkillMatrix hosted listing (hostedUrl). LinkedIn
// has a public share-intent that pre-fills a post with the link; Naukri/Indeed
// have no public share endpoint, so the shareable link is the hosted URL itself
// (recruiter copies it to post). No fabricated/dead board URLs.
function buildShareUrl(channel, hostedUrl) {
  const url = String(hostedUrl || '');
  switch (normalizeChannelName(channel)) {
    case 'linkedin':
      return `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`;
    case 'naukri':
    case 'indeed':
    default:
      return url;
  }
}

function buildExternalPostingPlan(payload = {}, defaults = {}, hostedUrl = '') {
  const channels = Array.isArray(payload?.channels) ? payload.channels : EXTERNAL_CHANNELS;
  return channels
    .filter(Boolean)
    .map((channel) => {
      const name = normalizeChannelName(channel);
      if (!EXTERNAL_CHANNELS.includes(name)) return null;
      return {
        name,
        status: 'pending',
        reference: '',
        hostedUrl,
        shareUrl: buildShareUrl(name, hostedUrl),
        url: buildShareUrl(name, hostedUrl),
        live: false,
        postedAt: null,
        error: '',
        payload: {
          title: payload?.title || defaults?.title || 'Untitled Position',
          companyName: payload?.companyName || defaults?.companyName || '',
          location: payload?.location || defaults?.location || '',
          experience: payload?.experience || defaults?.experience || '',
          jobType: payload?.jobType || defaults?.jobType || 'Full-Time',
          department: payload?.department || defaults?.department || '',
          skillsRequired: payload?.skillsRequired || defaults?.skillsRequired || [],
          salaryRange: payload?.salaryRange || defaults?.salaryRange || 'Negotiable',
          descriptionText: payload?.descriptionText || defaults?.descriptionText || '',
        },
      };
    })
    .filter(Boolean);
}

function applyChannelPostingResult(step, result = {}) {
  const shareUrl = result?.shareUrl || step.shareUrl || '';
  return {
    ...step,
    status: result?.status || 'failed',
    reference: result?.reference || step.reference || '',
    hostedUrl: result?.hostedUrl || step.hostedUrl || '',
    shareUrl,
    url: result?.url || shareUrl || step.url || '',
    live: result?.live ?? step.live ?? false,
    postedAt: result?.postedAt || step.postedAt || new Date(),
    error: result?.error || '',
  };
}

async function postToExternalChannel(channel, payload = {}, hostedUrl = '') {
  const name = normalizeChannelName(channel);
  const shareUrl = buildShareUrl(name, hostedUrl);
  const liveEndpoint = process.env[`JOB_BOARD_${name.toUpperCase()}_API_URL`];
  const apiKey = process.env[`JOB_BOARD_${name.toUpperCase()}_API_KEY`];

  // A real board integration: hand it the SkillMatrix hosted link to post.
  if (liveEndpoint) {
    // Only the live path gets a reference — it is the idempotency key handed to
    // the board. On the share-only path a generated id like "NAU-LX8Q2K-..."
    // looks exactly like a real Naukri job id, and reads as proof of a posting
    // that never happened.
    const reference = buildChannelReference(name, payload);
    try {
      const response = await axios.post(
        liveEndpoint,
        {
          channel: name,
          job: payload,
          reference,
          hostedUrl,
        },
        {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
          timeout: 30000,
        }
      );

      const isSuccess = response?.data?.success !== false;
      return {
        status: isSuccess ? 'posted' : 'failed',
        reference: response?.data?.reference || reference,
        hostedUrl,
        shareUrl,
        url: response?.data?.url || shareUrl,
        live: true,
        postedAt: new Date(),
        error: isSuccess ? '' : (response?.data?.error || 'Posting failed'),
      };
    } catch (error) {
      return {
        status: 'failed',
        reference,
        hostedUrl,
        shareUrl,
        url: shareUrl,
        live: true,
        postedAt: new Date(),
        error: error?.response?.data?.error || error?.message || 'Posting failed',
      };
    }
  }

  // No board API configured — NOTHING was posted to any external board. The
  // recruiter gets a ready-to-share link to the hosted SkillMatrix listing
  // (one-click intent for LinkedIn, copy-to-post otherwise). `live: false` is
  // the signal callers and the UI must key off; it means "not on that board".
  return {
    status: 'shared',
    reference: '',
    hostedUrl,
    shareUrl,
    url: shareUrl,
    live: false,
    postedAt: new Date(),
    error: '',
  };
}

async function postExternalChannels(channels = [], payload = {}, hostedUrl = '') {
  const plan = buildExternalPostingPlan({ channels, ...payload }, payload, hostedUrl);
  const results = [];
  for (const step of plan) {
    const result = await postToExternalChannel(step.name, step.payload, hostedUrl);
    results.push(applyChannelPostingResult(step, result));
  }
  return results;
}

/**
 * Service to handle automatic job posting to external system
 */

// Create transporter using environment variables
const createTransporter = () => {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    secure: true, // Use STARTTLS instead of direct TLS
    tls: {
      rejectUnauthorized: false // Allow self-signed certificates
    },
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
};

// Function to send notification email to HR
async function sendHRNotificationEmail(hrEmail, jobDetails, publicUrl, jobPostId) {
  try {
    console.log(`📧 Sending job posting notification to HR: ${hrEmail}`);
    
    const transporter = createTransporter();
    
    // Get frontend URL from environment variables
    const frontendUrl = process.env.FRONTEND_URL;
    const jobPortalLoginUrl = `${frontendUrl}/jobportal/login`;
    const jobPostViewUrl = `${frontendUrl}/jobportal/dashboard`; // Assuming HR views job posts in their dashboard
    
    const mailOptions = {
      from: `"SkillMatrix ATS" <${process.env.SMTP_USER}>`,
      to: hrEmail,
      subject: `✅ New Job Posted: ${jobDetails.title || 'Untitled Position'}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0; color: white;">
            <h1 style="margin: 0; font-size: 28px;">Job Posted Successfully!</h1>
            <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Your job has been automatically posted</p>
          </div>
          
          <div style="background: white; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
            <h2 style="color: #333; margin-top: 0;">${jobDetails.title || 'Untitled Position'}</h2>
            
            <div style="background: #f5f7ff; border-left: 4px solid #667eea; padding: 15px; margin: 20px 0; border-radius: 0 4px 4px 0;">
              <h3 style="margin-top: 0; color: #667eea;">Job Details</h3>
              <p style="margin: 5px 0;"><strong>Company:</strong> ${jobDetails.companyName || 'Not specified'}</p>
              <p style="margin: 5px 0;"><strong>Location:</strong> ${jobDetails.location || 'Not specified'}</p>
              <p style="margin: 5px 0;"><strong>Experience:</strong> ${jobDetails.experience || 'Not specified'}</p>
              ${jobDetails.salary ? `<p style="margin: 5px 0;"><strong>Salary Range:</strong> ${jobDetails.salary}</p>` : ''}
            </div>
            
            <div style="text-align: center; margin: 30px 0;">
              <p style="font-size: 16px; color: #333; margin-bottom: 20px;">Public Job URL (Share this link with candidates):</p>
              <div style="background: #f0f0f0; padding: 15px; border-radius: 8px; word-break: break-all; font-family: monospace; font-size: 14px;">
                ${publicUrl}
              </div>
              <p style="margin-top: 10px; font-size: 14px; color: #666;">
                Copy and share this URL with candidates or use it to promote the position
              </p>
            </div>
            
            <div style="display: flex; justify-content: center; gap: 20px; flex-wrap: wrap; margin: 30px 0;">
              <a href="${jobPostViewUrl}" 
                 style="background: #667eea; color: white; padding: 12px 25px; text-decoration: none; border-radius: 6px; font-weight: bold;">
                View Job Post
              </a>
              <a href="${jobPortalLoginUrl}" 
                 style="background: #f0f0f0; color: #333; padding: 12px 25px; text-decoration: none; border-radius: 6px; font-weight: bold; border: 1px solid #ddd;">
                Job Portal Login
              </a>
            </div>
            
            <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
              <p style="color: #666; font-size: 14px; text-align: center;">
                This job was automatically posted when you uploaded the job description through the main ATS.
              </p>
            </div>
          </div>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
    console.log(`✅ Job posting notification sent successfully to: ${hrEmail}`);
  } catch (error) {
    console.error(`❌ Failed to send job posting notification to ${hrEmail}:`, error.message);
  }
}

// Function to send registration guidance email to HR (when user doesn't exist as job poster)
async function sendRegistrationGuidanceEmail(hrEmail) {
  try {
    console.log(`📧 Sending registration guidance to HR: ${hrEmail}`);
    
    const transporter = createTransporter();
    
    // Get frontend URL from environment variables
    const frontendUrl = process.env.FRONTEND_URL;
    const jobPortalRegisterUrl = `${frontendUrl}/jobportal/register`;
    const jobPortalLoginUrl = `${frontendUrl}/jobportal/login`;
    
    const mailOptions = {
      from: `"SkillMatrix ATS" <${process.env.SMTP_USER}>`,
      to: hrEmail,
      subject: "📝 Please Register for Job Posting Feature",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0; color: white;">
            <h1 style="margin: 0; font-size: 28px;">Job Posting Feature</h1>
            <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Registration Required</p>
          </div>
          
          <div style="background: white; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
            <h2 style="color: #333; margin-top: 0;">Welcome to SkillMatrix Job Posting!</h2>
            
            <p>Hello,</p>
            
            <p>We noticed you've uploaded a job description through our main ATS, but you don't have an account in our Job Posting feature yet.</p>
            
            <div style="background: #fff8e1; border-left: 4px solid #ffc107; padding: 15px; margin: 20px 0; border-radius: 0 4px 4px 0;">
              <h3 style="margin-top: 0; color: #ff9800;">Please register in the Job Post feature</h3>
              <p style="margin-bottom: 0;">
                Once registered, the documents you upload will automatically create a job post, which can then be used to promote candidates.
              </p>
            </div>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${jobPortalRegisterUrl}" 
                 style="background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%); color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">
                Register for Job Posting
              </a>
            </div>
            
            <p style="text-align: center; color: #666;">
              Already have an account? <a href="${jobPortalLoginUrl}" style="color: #f5576c;">Login here</a>
            </p>
            
            <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
              <p style="color: #666; font-size: 14px; text-align: center;">
                After registration, all job descriptions you upload will be automatically posted with public URLs for easy candidate promotion.
              </p>
            </div>
          </div>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
    console.log(`✅ Registration guidance email sent successfully to: ${hrEmail}`);
  } catch (error) {
    console.error(`❌ Failed to send registration guidance email to ${hrEmail}:`, error.message);
  }
}

// Function to extract job details from JD using external API
async function extractJobDetailsFromJD(jobDescriptionBuffer, filename) {
  try {
    console.log('📤 Extracting job details from JD using external API...');
    
    const formData = new FormData();
    formData.append('job_description', jobDescriptionBuffer, {
      filename: filename,
      contentType: 'application/pdf'
    });

    // Use environment variable for API endpoint
    const response = await axios.post(
      process.env.EXTERNAL_JOB_POSTING_API || process.env.JOB_EXTRACT,
      formData,
      {
        headers: {
          ...formData.getHeaders()
        },
        timeout: 30000 // 30 second timeout
      }
    );

    if (response.data.success) {
      console.log('✅ Job details extracted successfully');
      return response.data.data;
    } else {
      throw new Error('Failed to extract job details from JD');
    }
  } catch (error) {
    console.error('❌ Error extracting job details:', error.message);
    throw error;
  }
}

// Function to check if user exists as job poster
async function validateJobPoster(userEmail) {
  try {
    console.log(`🔍 Validating if user ${userEmail} exists as job poster...`);
    
    // Check if the user exists in the job poster collection
    const jobPoster = await SqlModels.JobPoster.findOne({ where: { email: userEmail } });
    
    if (jobPoster) {
      console.log(`✅ User ${userEmail} is a valid job poster`);
      return { isValid: true, jobPoster };
    } else {
      console.log(`❌ User ${userEmail} is not registered as a job poster`);
      return { isValid: false, jobPoster: null };
    }
  } catch (error) {
    console.error('❌ Error validating job poster:', error.message);
    return { isValid: false, jobPoster: null };
  }
}

// Function to create job post in external system
async function createExternalJobPost(jobDetails, jobPoster, jobDescriptionBuffer, filename) {
  try {
    console.log('📤 Creating job post in external system...');
    
    // Upload job description file to S3 if provided
    let s3Key = '';
    if (jobDescriptionBuffer && filename) {
      try {
        const safeTitle = (jobDetails.title || 'Untitled').replace(/\s+/g, '_');
        const fileName = `JD_${safeTitle}_${Date.now()}_${uuidv4()}${path.extname(filename)}`;
        const folderPrefix = process.env.JD_FOLDER || 'jobposting-jd-files';
        const key = `${folderPrefix}/${fileName}`;
        const result = await uploadToS3(jobDescriptionBuffer, key, 'application/pdf'); // Assuming PDF, but could be dynamic
        s3Key = result?.Key || key;
        console.log(`✅ Job description file uploaded to S3: ${s3Key}`);
      } catch (uploadError) {
        console.error('❌ Error uploading job description file to S3:', uploadError.message);
        // Continue without the file if upload fails
      }
    }
    
    // Prepare job post data - properly mapping fields from extracted data
    const jobPostData = {
      title: jobDetails.title || 'Untitled Position',
      companyName: jobDetails.companyName || jobPoster.companyName || 'Unknown Company',
      location: jobDetails.location || '',
      jobType: jobDetails.type || 'Full-Time', // Mapping "type" to "jobType"
      experience: jobDetails.experience || '',
      department: jobDetails.department || '',
      skillsRequired: jobDetails.skills ? jobDetails.skills.split(',').map(skill => skill.trim()) : [], // Convert comma-separated string to array
      salaryRange: jobDetails.salary || 'Negotiable',
      descriptionText: jobDetails.description || '',
      jobDescriptionFile: s3Key, // Add the S3 key for the job description file
      postedById: jobPoster.id
    };

    // Create job post in our system first
    const jobPost = await SqlModels.JobPost.create(jobPostData);
    
    // Generate public URL for the job post
    const publicId = jobPost.id;
    jobPost.publicId = publicId;
    await jobPost.save();
    
    const publicUrl = `${process.env.FRONTEND_URL}/jobs/${publicId}`;
    
    console.log(`✅ Job post created successfully with public URL: ${publicUrl}`);
    return { success: true, jobPost, publicUrl };
  } catch (error) {
    console.error('❌ Error creating external job post:', error.message);
    throw error;
  }
}

// Fill company/location/experience/department from data we DO have when the JD
// text omits them, so the posting + email aren't full of "Not specified".
function enrichJobDetails(jobDetails, hrCompanyName) {
  const jd = { ...jobDetails };
  const blob = `${jd.title || ''} ${jd.description || ''}`;

  // Company: prefer the JD's own value, else the HR account's company.
  if (!jd.companyName || !String(jd.companyName).trim()) {
    jd.companyName = (hrCompanyName && String(hrCompanyName).trim()) || '';
  }

  // Experience: an explicit "N years" wins; else detect fresher / entry-level.
  if (!jd.experience || !String(jd.experience).trim()) {
    const yrs = blob.match(/(\d+\s*(?:\+|-|–|to)?\s*\d*)\s*years?/i);
    if (yrs) jd.experience = yrs[0].trim();
    else if (/\b(fresher|fresh graduate|entry[-\s]?level|recent graduate|0\s*[-–]\s*1\s*year)\b/i.test(blob))
      jd.experience = 'Fresher (0–1 years)';
  }

  // Location: real city if the extractor found one; else fall back to work mode.
  if (!jd.location || !String(jd.location).trim()) {
    if (/\bhybrid\b/i.test(blob)) jd.location = 'Hybrid';
    else if (/\b(remote|work from home|wfh)\b/i.test(blob)) jd.location = 'Remote';
    else if (/\bon[-\s]?site|in[-\s]?office\b/i.test(blob)) jd.location = 'On-site';
  }

  // Department: infer from the role title.
  if (!jd.department || !String(jd.department).trim()) {
    const t = jd.title || '';
    if (/\b(ai|ml|machine learning|data scien)/i.test(t)) jd.department = 'AI / Machine Learning';
    else if (/\bengineer|developer|software\b/i.test(t)) jd.department = 'Engineering';
    else if (/\bhr|human resource\b/i.test(t)) jd.department = 'Human Resources';
    else if (/\bsales|business development\b/i.test(t)) jd.department = 'Sales';
  }

  return jd;
}

// Main function to handle automatic job posting
async function handleAutomaticJobPosting(jobDescriptionBuffer, filename, userEmail) {
  try {
    console.log(`🚀 Starting automatic job posting process for user: ${userEmail}`);
    
    // Step 1: Validate if user is a job poster
    const validation = await validateJobPoster(userEmail);
    if (!validation.isValid) {
      console.log('⚠️  User is not a job poster. Sending registration guidance email.');
      // Send registration guidance email
      await sendRegistrationGuidanceEmail(userEmail);
      
      return { 
        success: false, 
        reason: 'User is not registered as a job poster',
        jobPost: null,
        publicUrl: null
      };
    }
    
    // Step 2: Extract job details from JD
    const rawDetails = await extractJobDetailsFromJD(jobDescriptionBuffer, filename);

    // Pull the HR's company from their account so gaps the JD doesn't state get
    // filled (the JD often omits company/location/experience entirely).
    let hrCompany = '';
    try {
      const hr = await SqlModels.User.findOne({ where: { email: userEmail } });
      hrCompany = hr?.companyName || '';
    } catch (e) {
      console.warn('⚠️  Could not load HR company name:', e.message);
    }
    const jobDetails = enrichJobDetails(rawDetails, hrCompany);
    console.log('🪄 Enriched job details:', {
      company: jobDetails.companyName, location: jobDetails.location,
      experience: jobDetails.experience, department: jobDetails.department,
    });

    // Step 3: Create job post in external system (pass the job description buffer and filename)
    const result = await createExternalJobPost(jobDetails, validation.jobPoster, jobDescriptionBuffer, filename);
    
    // Step 4: Send notification email to HR with job details and public URL
    await sendHRNotificationEmail(userEmail, jobDetails, result.publicUrl, result.jobPost.id);
    
    console.log('🎉 Automatic job posting process completed successfully');
    return {
      success: true,
      jobPost: result.jobPost,
      publicUrl: result.publicUrl
    };
  } catch (error) {
    console.error('❌ Automatic job posting failed:', error.message);
    return {
      success: false,
      error: error.message,
      jobPost: null,
      publicUrl: null
    };
  }
}

module.exports = {
  handleAutomaticJobPosting,
  extractJobDetailsFromJD,
  validateJobPoster,
  createExternalJobPost,
  sendHRNotificationEmail,
  sendRegistrationGuidanceEmail,
  buildExternalPostingPlan,
  buildShareUrl,
  applyChannelPostingResult,
  postToExternalChannel,
  postExternalChannels,
};