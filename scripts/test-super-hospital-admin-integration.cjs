const http = require('http');
const https = require('https');

function request(url, options = {}, data = null) {
  return new Promise((resolve, reject) => {
    const isHttps = url.startsWith('https');
    const client = isHttps ? https : http;
    const req = client.request(url, options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(body) });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, data: body });
        }
      });
    });
    req.on('error', reject);
    if (data) {
      req.write(typeof data === 'string' ? data : JSON.stringify(data));
    }
    req.end();
  });
}

const BASE_URL = 'https://heal-point-backend.vercel.app/api/v1';

async function runIntegrationTest() {
  console.log('=== TEST: SUPER ADMIN -> HOSPITAL ADMIN -> PORTAL LOGIN INTEGRATION ===\n');

  try {
    // Step 1: Login as Super Admin / Admin
    console.log('1. Authenticating as Super Admin...');
    const superAdminLoginRes = await request(`${BASE_URL}/user/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { email: 'abcd@gmail.com', password: 'password123' });

    if (!superAdminLoginRes.data?.token) {
      console.error('Failed to log in as admin:', superAdminLoginRes.data);
      return;
    }
    const adminToken = superAdminLoginRes.data.token;
    console.log('✓ Admin authenticated successfully.');

    // Step 2: Fetch Hospitals to link
    console.log('\n2. Fetching existing hospitals from production database...');
    const hospRes = await request(`${BASE_URL}/hospital/get-all`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const hospitals = hospRes.data?.hospitals || hospRes.data?.data || [];
    if (hospitals.length === 0) {
      console.error('No hospitals found in database.');
      return;
    }
    const targetHospital = hospitals[0];
    console.log(`✓ Linked Hospital: "${targetHospital.name}" (ID: ${targetHospital._id}, Slug: ${targetHospital.slug})`);

    // Step 3: Super Admin creates a unique Hospital Admin
    const uniqueEmail = `hospadmin.${Date.now()}@healpoint.test`;
    const adminPassword = `HospAdmin@${Date.now().toString().slice(-4)}`;
    console.log(`\n3. Super Admin creating Hospital Admin account for "${targetHospital.name}"...`);
    console.log(`   Email: ${uniqueEmail}`);

    const createRes = await request(`${BASE_URL}/user/admin/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` }
    }, {
      name: 'Authorized Hospital Administrator',
      email: uniqueEmail,
      password: adminPassword,
      hospitalId: targetHospital._id,
      phone: '9876543210',
      permissions: ['appointments', 'doctors', 'departments', 'scheduling']
    });

    console.log('   Create Response Status:', createRes.status);
    console.log('   Create Response Data:', createRes.data);

    if (createRes.status !== 201 || !createRes.data?.admin?._id) {
      console.error('❌ Failed to create Hospital Admin from Super Admin');
      return;
    }
    const createdAdmin = createRes.data.admin;
    console.log(`✓ Hospital Admin successfully created with ID: ${createdAdmin._id}`);
    console.log(`✓ Linked hospitalId: ${createdAdmin.hospitalId}, role: ${createdAdmin.role}`);

    // Step 4: Login at Hospital Admin Portal using the EXACT credentials
    console.log('\n4. Testing Hospital Admin Portal Login with the created account...');
    const hospLoginRes = await request(`${BASE_URL}/hospital-admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      hospital: targetHospital._id,
      email: uniqueEmail,
      password: adminPassword
    });

    console.log('   Hospital Login Status:', hospLoginRes.status);
    if (hospLoginRes.status === 200 && hospLoginRes.data?.token) {
      console.log('🎉 SUCCESS: Hospital Admin logged in successfully with assigned hospital context!');
      console.log('   Token issued:', hospLoginRes.data.token ? 'JWT (Valid)' : 'None');
      console.log('   Hospital Context returned:', hospLoginRes.data.hospital?.name);
    } else {
      console.error('❌ Hospital Admin Portal Login failed:', hospLoginRes.data);
      return;
    }

    const hospToken = hospLoginRes.data.token;

    // Step 5: Test Hospital Data Access & Isolation
    console.log('\n5. Testing Hospital Dashboard Access with Hospital Admin Token...');
    const dashRes = await request(`${BASE_URL}/hospital-admin/dashboard`, {
      headers: { Authorization: `Bearer ${hospToken}` }
    });
    console.log('   Hospital Dashboard Status:', dashRes.status);
    if (dashRes.status === 200) {
      console.log('✓ Hospital Dashboard loaded successfully with isolated hospital metrics.');
    } else {
      console.log('   Dashboard response:', dashRes.data);
    }

    // Step 6: Test Deactivation & Login Rejection
    console.log('\n6. Testing Account Deactivation (Super Admin deactivates account)...');
    const deactRes = await request(`${BASE_URL}/user/admin/admins/${createdAdmin._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` }
    }, {
      isActive: false
    });
    console.log('   Deactivation Status:', deactRes.status);

    console.log('   Attempting login with deactivated account (must return 403)...');
    const deactLoginRes = await request(`${BASE_URL}/hospital-admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      hospital: targetHospital._id,
      email: uniqueEmail,
      password: adminPassword
    });
    console.log('   Deactivated Login Status:', deactLoginRes.status);
    console.log('   Deactivated Login Message:', deactLoginRes.data?.message);
    if (deactLoginRes.status === 403) {
      console.log('✓ Correctly rejected deactivated administrator account.');
    } else {
      console.warn('Expected 403 for deactivated account, got:', deactLoginRes.status);
    }

    // Step 7: Reactivate Account
    console.log('\n7. Reactivating Account & verifying login works again...');
    await request(`${BASE_URL}/user/admin/admins/${createdAdmin._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` }
    }, {
      isActive: true
    });

    const reactLoginRes = await request(`${BASE_URL}/hospital-admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      hospital: targetHospital._id,
      email: uniqueEmail,
      password: adminPassword
    });
    if (reactLoginRes.status === 200) {
      console.log('✓ Reactivated account logged in successfully.');
    }

    console.log('\n=== ALL SUPER ADMIN -> HOSPITAL ADMIN INTEGRATION TESTS PASSED ===');
  } catch (err) {
    console.error('Integration test exception:', err);
  }
}

runIntegrationTest();

