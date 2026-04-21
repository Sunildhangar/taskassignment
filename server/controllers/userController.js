const { getUserModel, getAppointmentModel, getAIAnalysisModel, getReportModel } = require('../utils/modelHelper.js');

const STATS_CACHE_TTL_MS = 5 * 60 * 1000;
const statsCache = new Map();

const getStatsCacheKey = (role, userId) => {
  if (role === 'admin') {
    return 'admin:global';
  }

  return `${role}:${userId}`;
};

const getCachedStats = (key) => {
  const entry = statsCache.get(key);

  if (!entry) {
    return null;
  }

  if (entry.expiresAt <= Date.now()) {
    statsCache.delete(key);
    return null;
  }

  return entry.stats;
};

const setCachedStats = (key, stats) => {
  statsCache.set(key, {
    stats,
    expiresAt: Date.now() + STATS_CACHE_TTL_MS
  });
};

const clearDashboardStatsCache = () => {
  statsCache.clear();
};

const getAdminUserStats = async (User) => {
  if (typeof User.aggregate === 'function') {
    const roleCounts = await User.aggregate([
      {
        $group: {
          _id: '$role',
          count: { $sum: 1 }
        }
      }
    ]);

    const countsByRole = roleCounts.reduce((acc, item) => {
      acc[item._id] = item.count;
      return acc;
    }, {});

    return {
      totalUsers: roleCounts.reduce((sum, item) => sum + item.count, 0),
      totalPatients: countsByRole.patient || 0,
      totalDoctors: countsByRole.doctor || 0
    };
  }

  const [totalUsers, totalPatients, totalDoctors] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ role: 'patient' }),
    User.countDocuments({ role: 'doctor' })
  ]);

  return {
    totalUsers,
    totalPatients,
    totalDoctors
  };
};

const getUsers = async (req, res, next) => {
  try {
    const { role, search } = req.query;
    const User = getUserModel();
    let query = {};

    if (role) {
      query.role = role;
    }

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }

    let users = await User.find(query);
    
    // Remove passwords and sort
    users = users.map(u => {
      const { password, ...userWithoutPassword } = u;
      return userWithoutPassword;
    });
    
    users.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    users = users.slice(0, 100);

    res.json({
      success: true,
      count: users.length,
      users
    });
  } catch (error) {
    next(error);
  }
};

const getUserById = async (req, res, next) => {
  try {
    const User = getUserModel();
    let user = await User.findById(req.params.id);
    
    // Remove password
    if (user && user.password) {
      const { password, ...userWithoutPassword } = user;
      user = userWithoutPassword;
    }
    
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({
      success: true,
      user
    });
  } catch (error) {
    next(error);
  }
};

const updateUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    const allowedUpdates = ['name', 'phone', 'dateOfBirth', 'address', 'specialization', 'licenseNumber', 'bloodGroup', 'emergencyContact', 'isActive', 'role'];
    const updates = Object.keys(req.body);
    const isValidOperation = updates.every(update => allowedUpdates.includes(update));

    if (!isValidOperation) {
      return res.status(400).json({ message: 'Invalid updates' });
    }

    const User = getUserModel();
    let user = await User.findByIdAndUpdate(
      id,
      req.body,
      { new: true, runValidators: true }
    );
    
    // Remove password
    if (user && user.password) {
      const { password, ...userWithoutPassword } = user;
      user = userWithoutPassword;
    }

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({
      success: true,
      user
    });
  } catch (error) {
    next(error);
  }
};

const deleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;

    // Don't allow self-deletion
    if (id === req.user.id) {
      return res.status(400).json({ message: 'Cannot delete your own account' });
    }

    const User = getUserModel();
    const user = await User.findByIdAndDelete(id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({
      success: true,
      message: 'User deleted'
    });
  } catch (error) {
    next(error);
  }
};

const getDashboardStats = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const role = req.user.role;
    const cacheKey = getStatsCacheKey(role, userId);
    const cachedStats = getCachedStats(cacheKey);

    if (cachedStats) {
      return res.json({
        success: true,
        stats: cachedStats
      });
    }

    let stats = {};

    const User = getUserModel();
    const Appointment = getAppointmentModel();
    const AIAnalysis = getAIAnalysisModel();
    
    if (role === 'admin') {
      const userStatsPromise = getAdminUserStats(User);
      const [userStats, totalAppointments, totalAnalyses, pendingAppointments] = await Promise.all([
        userStatsPromise,
        Appointment.countDocuments(),
        AIAnalysis.countDocuments(),
        Appointment.countDocuments({ status: 'pending' })
      ]);

      stats = {
        totalUsers: userStats.totalUsers,
        totalPatients: userStats.totalPatients,
        totalDoctors: userStats.totalDoctors,
        totalAppointments,
        totalAnalyses,
        pendingAppointments
      };
    } else if (role === 'doctor') {
      const Appointment = getAppointmentModel();
      const AIAnalysis = getAIAnalysisModel();
      const myAppointments = await Appointment.countDocuments({ doctor: userId });
      const pendingAppointments = await Appointment.countDocuments({ doctor: userId, status: 'pending' });
      const completedAppointments = await Appointment.countDocuments({ doctor: userId, status: 'completed' });
      const myAnalyses = await AIAnalysis.countDocuments({ doctor: userId });
      const myPatients = await Appointment.distinct('patient', { doctor: userId });

      stats = {
        myAppointments,
        pendingAppointments,
        completedAppointments,
        myAnalyses,
        totalPatients: myPatients.length
      };
    } else if (role === 'patient') {
      const Appointment = getAppointmentModel();
      const Report = getReportModel();
      const AIAnalysis = getAIAnalysisModel();
      const myAppointments = await Appointment.countDocuments({ patient: userId });
      const upcomingAppointments = await Appointment.countDocuments({ 
        patient: userId, 
        status: { $in: ['pending', 'confirmed'] },
        appointmentDate: { $gte: new Date() }
      });
      const myReports = await Report.countDocuments({ patient: userId });
      const myAnalyses = await AIAnalysis.countDocuments({ patient: userId });

      stats = {
        myAppointments,
        upcomingAppointments,
        myReports,
        myAnalyses
      };
    }

    setCachedStats(cacheKey, stats);

    res.json({
      success: true,
      stats
    });
  } catch (error) {
    next(error);
  }
};

const getHealthTrends = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const role = req.user.role;

    const AIAnalysis = getAIAnalysisModel();
    let analyses = [];

    // For admin, get all analyses; for others, get their own
    if (role === 'admin') {
      analyses = await AIAnalysis.find({});
    } else {
      analyses = await AIAnalysis.find({ patient: userId });
    }
    
    // Sort by creation date
    analyses.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    const trends = analyses.map(analysis => ({
      date: analysis.createdAt,
      severity: analysis.aiResponse?.severity || 'low',
      confidence: analysis.aiResponse?.confidence || 0,
      accuracy: analysis.accuracy || null,
      diagnosisCount: analysis.aiResponse?.possibleDiagnosis?.length || 0
    }));

    res.json({
      success: true,
      trends
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getUsers,
  getUserById,
  updateUser,
  deleteUser,
  getDashboardStats,
  getHealthTrends,
  clearDashboardStatsCache
};
