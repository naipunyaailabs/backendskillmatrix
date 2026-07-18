const express = require('express');
const router = express.Router();
const XLSX = require('xlsx');
const storageService = require('../services/storageService');

const EXCEL_FILE_KEY = 'leads/leads_data.xlsx'; // Fixed path in Blob storage

/**
 * Helper: Download Excel from Blob storage
 */
async function downloadExcelFromMinIO() {
  try {
    const { stream } = await storageService.getReadStream(EXCEL_FILE_KEY);

    // Convert stream to buffer
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);

    // Read Excel from buffer
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const worksheet = workbook.Sheets[workbook.SheetNames[0]];
    const data = XLSX.utils.sheet_to_json(worksheet);

    return { workbook, data };
  } catch (error) {
    if (error.statusCode === 404) {
      // File doesn't exist yet - return empty
      return { workbook: null, data: [] };
    }
    throw error;
  }
}

/**
 * Helper: Initialize Excel file in Blob storage if it doesn't exist
 */
async function initializeExcelFile() {
  try {
    // Try to download the existing file
    const { workbook } = await downloadExcelFromMinIO();

    // If workbook is null, file doesn't exist and we need to create it
    if (!workbook) {
      console.log('Excel file does not exist in Blob storage. Creating a new one...');

      // Create a new workbook with headers
      const headers = ['Date/Time', 'Name', 'Email', 'Contact', 'Service', 'Status'];
      const worksheet = XLSX.utils.aoa_to_sheet([headers]);

      // Set column widths for better readability
      worksheet['!cols'] = [
        { wch: 20 }, // Date/Time
        { wch: 25 }, // Name
        { wch: 30 }, // Email
        { wch: 18 }, // Contact
        { wch: 35 }, // Service
        { wch: 12 }  // Status
      ];

      // Create new workbook
      const newWorkbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(newWorkbook, worksheet, 'Leads');

      // Upload to Blob storage
      await uploadExcelToMinIO(newWorkbook);

      console.log('✅ Excel file successfully created in Blob storage');
    } else {
      console.log('✅ Excel file already exists in Blob storage');
    }
  } catch (error) {
    console.error('❌ Error initializing Excel file:', error);
    throw error;
  }
}

/**
 * Helper: Upload Excel to Blob storage
 */
async function uploadExcelToMinIO(workbook) {
  // Convert workbook to buffer
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

  await storageService.upload(
    EXCEL_FILE_KEY,
    buffer,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );

  // Generate shareable download link (valid for 7 days)
  return storageService.getSignedDownloadUrl(EXCEL_FILE_KEY, 'leads_data.xlsx', 604800);
}

/**
 * POST /api/save-lead
 * Save lead information to Excel file in Blob storage
 */
router.post('/save-lead', async (req, res) => {
  try {
    const { name, email, contact, service } = req.body;

    // Validation
    if (!name || !email || !contact || !service) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required'
      });
    }

    // Prepare lead data with timestamp
    const leadData = {
      'Date/Time': new Date().toLocaleString('en-US', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      }),
      'Name': name,
      'Email': email,
      'Contact': contact,
      'Service': service,
      'Status': 'New'
    };

    // Download existing Excel from Blob storage (or get empty array)
    const { workbook, data: existingData } = await downloadExcelFromMinIO();

    // Add new lead to existing data
    existingData.push(leadData);

    // Create new workbook and worksheet
    const newWorksheet = XLSX.utils.json_to_sheet(existingData);

    // Set column widths for better readability
    newWorksheet['!cols'] = [
      { wch: 20 }, // Date/Time
      { wch: 25 }, // Name
      { wch: 30 }, // Email
      { wch: 18 }, // Contact
      { wch: 35 }, // Service
      { wch: 12 }  // Status
    ];

    // Create new workbook
    const newWorkbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(newWorkbook, newWorksheet, 'Leads');

    // Upload to Blob storage and get shareable link
    const downloadUrl = await uploadExcelToMinIO(newWorkbook);

    console.log(`✅ Lead saved to Blob storage: ${name} - ${email} - ${service}`);
    console.log(`📎 Download Link: ${downloadUrl}`);

    res.status(200).json({
      success: true,
      message: 'Lead saved successfully',
      data: leadData,
      downloadUrl: downloadUrl,
      totalLeads: existingData.length
    });

  } catch (error) {
    console.error('❌ Error saving lead:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to save lead',
      error: error.message
    });
  }
});

/**
 * GET /api/leads
 * Retrieve all leads from Blob storage
 */
router.get('/leads', async (req, res) => {
  try {
    const { data: leads } = await downloadExcelFromMinIO();

    res.status(200).json({
      success: true,
      data: leads,
      count: leads.length
    });

  } catch (error) {
    console.error('❌ Error retrieving leads:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve leads',
      error: error.message
    });
  }
});

/**
 * GET /api/leads/download-link
 * Get shareable download link for Excel file
 */
router.get('/leads/download-link', async (req, res) => {
  try {
    // Generate download link (valid for 7 days)
    const downloadUrl = await storageService.getSignedDownloadUrl(EXCEL_FILE_KEY, 'leads_data.xlsx', 604800);

    res.status(200).json({
      success: true,
      downloadUrl: downloadUrl,
      expiresIn: '7 days',
      message: 'Share this link to download the latest leads Excel file'
    });

  } catch (error) {
    console.error('❌ Error generating download link:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to generate download link',
      error: error.message
    });
  }
});

module.exports = {
  router,
  initializeExcelFile // Export the new function
};
