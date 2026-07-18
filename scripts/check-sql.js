require('dotenv').config();
const { sequelize } = require('../config/database');

(async () => {
  console.log('Testing Azure SQL connectivity...');
  console.log(`  host:     ${process.env.MSSQL_HOST}:${process.env.MSSQL_PORT}`);
  console.log(`  database: ${process.env.MSSQL_DATABASE}`);
  console.log(`  user:     ${process.env.MSSQL_USER}`);

  try {
    await sequelize.authenticate();
    console.log('✅ Connection authenticated');

    const [tables] = await sequelize.query(
      "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE'"
    );
    console.log(`✅ Query succeeded. Tables in DB: ${tables.length}`);
    tables.forEach((t) => console.log('   -', t.TABLE_NAME));

    console.log('\nConnection to Azure SQL is working.');
    process.exit(0);
  } catch (err) {
    console.error('❌ Azure SQL connection failed:');
    console.error('   ', err.message);
    if (err.original) console.error('   original:', err.original.message);
    process.exit(1);
  }
})();
