/**
 * Swagger/OpenAPI Configuration for AFIS Backend
 * Comprehensive API documentation for all endpoints
 */

import swaggerJSDoc from 'swagger-jsdoc';
import { Application } from 'express';
import swaggerUi from 'swagger-ui-express';
import env from '../config/env';

const swaggerDefinition = {
  openapi: '3.0.3',
  info: {
    title: 'AFIS - AI-Driven Autonomous Freight Intelligence System API',
    version: '1.0.0',
    description: `
      **AI-Driven Autonomous Freight Intelligence System (AFIS)**

      Production-ready government-grade API for Indian Railways freight management with:
      - Wagon fleet management and movement tracking
      - Route optimization on railway network graph
      - Government data integration from data.gov.in
      - AI/ML powered demand prediction and route optimization
      - Digital twin simulation for predictive analytics
      - WebSocket real-time updates
      - Role-based access control (Industry, Operator, Admin)
      - Comprehensive audit logging
      - Prometheus metrics

      ### Authentication
      All API endpoints (except /health, /metrics, /api/auth/login, /api/auth/register) require a valid JWT Bearer token.

      **Header:** \`Authorization: Bearer <access_token>\`

      ### Roles
      - **industry**: Freight bookers - can create/view their own bookings
      - **operator**: Railway operators - can approve/reject bookings, manage wagons/rakes
      - **admin**: System administrators - full access

      ### Rate Limiting
      - Production: 100 requests per 15 minutes per IP
      - Per-user limits enforced via Redis (configurable by role)

      ### WebSocket
      Real-time updates available at \`ws://localhost:5000\` with JWT authentication.
      Events: wagon:location-update, freight:status-change, alert:new, simulation:progress, rake:formation-complete
    `,
    contact: {
      name: 'AFIS Team',
      email: 'support@afis.gov.in',
      url: 'https://afis.gov.in',
    },
    license: {
      name: 'Government Use Only',
      url: 'https://afis.gov.in/license',
    },
  },
  servers: [
    {
      url: 'http://localhost:5000/api',
      description: 'Development server',
    },
    {
      url: 'https://api.afis.gov.in/api',
      description: 'Production server',
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT Access Token obtained from /api/auth/login',
      },
    },
    schemas: {
      // Common response wrapper
      ApiResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Operation successful' },
          data: { type: 'object' },
          pagination: {
            type: 'object',
            properties: {
              page: { type: 'integer', example: 1 },
              limit: { type: 'integer', example: 10 },
              total: { type: 'integer', example: 100 },
              pages: { type: 'integer', example: 10 },
            },
          },
        },
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          message: { type: 'string', example: 'Error message' },
          errors: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                message: { type: 'string' },
              },
            },
          },
        },
      },
      // Auth schemas
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'operator@railways.gov.in' },
          password: { type: 'string', format: 'password', example: 'SecurePass123!' },
          rememberMe: { type: 'boolean', example: false },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['name', 'email', 'password', 'role'],
        properties: {
          name: { type: 'string', example: 'Railway Operator' },
          email: { type: 'string', format: 'email', example: 'operator@railways.gov.in' },
          password: { type: 'string', format: 'password', example: 'SecurePass123!' },
          role: { type: 'string', enum: ['industry', 'operator', 'admin'], example: 'operator' },
          company: { type: 'string', example: 'Indian Railways' },
          phone: { type: 'string', example: '+91-9876543210' },
        },
      },
      AuthResponse: {
        type: 'object',
        properties: {
          user: {
            type: 'object',
            properties: {
              id: { type: 'string', example: '507f1f77bcf86cd799439011' },
              name: { type: 'string', example: 'Railway Operator' },
              email: { type: 'string', example: 'operator@railways.gov.in' },
              role: { type: 'string', enum: ['industry', 'operator', 'admin'] },
              company: { type: 'string', example: 'Indian Railways' },
              isActive: { type: 'boolean', example: true },
            },
          },
          accessToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
          refreshToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
        },
      },
      RefreshTokenRequest: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
        },
      },
      // Freight Request schemas
      FreightRequest: {
        type: 'object',
        properties: {
          _id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          userId: { type: 'string', example: '507f1f77bcf86cd799439012' },
          commodityType: { type: 'string', example: 'Coal' },
          sourceStation: { type: 'string', example: 'Mumbai' },
          destinationStation: { type: 'string', example: 'Delhi' },
          quantity: { type: 'number', example: 1000 },
          unit: { type: 'string', example: 'tonnes' },
          status: {
            type: 'string',
            enum: ['pending', 'info-requested', 'offered', 'deferred', 'awaiting-resources', 'approved', 'rejected', 'in-transit', 'delivered', 'closed', 'cancelled'],
            example: 'pending',
          },
          bookingRef: { type: 'string', example: 'AFIS-261024-7K3QX9C', description: 'Customer-facing reference with Luhn mod-32 check character' },
          operatorNotes: { type: 'string', example: 'Approved for priority movement' },
          estimatedDelivery: { type: 'string', format: 'date-time' },
          pnrNumber: { type: 'string', example: '1234567890' },
          assignedRake: { type: 'string', example: '507f1f77bcf86cd799439013' },
          assignedRoute: { type: 'string', example: '507f1f77bcf86cd799439014' },
          trackingEvents: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                event: { type: 'string', example: 'Booking created' },
                timestamp: { type: 'string', format: 'date-time' },
                location: { type: 'string', example: 'Mumbai' },
              },
            },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateFreightRequest: {
        type: 'object',
        required: ['commodityType', 'sourceStation', 'destinationStation', 'quantity'],
        properties: {
          commodityType: { type: 'string', example: 'Coal' },
          sourceStation: { type: 'string', example: 'Mumbai' },
          destinationStation: { type: 'string', example: 'Delhi' },
          quantity: { type: 'number', example: 1000 },
          unit: { type: 'string', example: 'tonnes', default: 'tonnes' },
        },
      },
      ApproveFreightRequest: {
        type: 'object',
        properties: {
          operatorNotes: { type: 'string', example: 'Approved for priority movement' },
          estimatedDelivery: { type: 'string', format: 'date-time', example: '2026-09-01T10:00:00Z' },
        },
      },
      RejectFreightRequest: {
        type: 'object',
        properties: {
          operatorNotes: { type: 'string', example: 'Insufficient wagon availability' },
        },
      },
      // Wagon schemas
      Wagon: {
        type: 'object',
        properties: {
          _id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          wagonNumber: { type: 'string', example: 'BFKN123456' },
          wagonType: { type: 'string', enum: ['flatcar', 'boxcar', 'tanker', 'hopper', 'gondola'], example: 'flatcar' },
          capacity: { type: 'number', example: 60 },
          currentLocation: { type: 'string', example: 'Mumbai' },
          status: { type: 'string', enum: ['available', 'assigned', 'in-transit', 'maintenance'], example: 'available' },
          assignedRake: { type: 'string', example: '507f1f77bcf86cd799439013' },
          lastMaintenance: { type: 'string', format: 'date-time' },
          nextMaintenanceDue: { type: 'string', format: 'date-time' },
          locationHistory: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                location: { type: 'string', example: 'Mumbai' },
                timestamp: { type: 'string', format: 'date-time' },
              },
            },
          },
          liveTracking: {
            type: 'object',
            nullable: true,
            description: 'Station-level or operator-entered tracking data (null when real-time telemetry is unintegrated)',
            properties: {
              trainNo: { type: 'string', example: '58501' },
              currentStation: { type: 'string', example: 'Nagpur' },
              delayMinutes: { type: 'number', example: 15 },
              speedKmh: { type: 'number', nullable: true, example: null },
              dataSource: { type: 'string', example: 'station-level' },
              fetchedAt: { type: 'string', format: 'date-time' },
            },
          },
        },
      },
      CreateWagonRequest: {
        type: 'object',
        required: ['wagonNumber', 'wagonType', 'capacity', 'currentLocation'],
        properties: {
          wagonNumber: { type: 'string', example: 'BFKN123456' },
          wagonType: { type: 'string', enum: ['flatcar', 'boxcar', 'tanker', 'hopper', 'gondola'], example: 'flatcar' },
          capacity: { type: 'number', example: 60 },
          currentLocation: { type: 'string', example: 'Mumbai' },
          status: { type: 'string', enum: ['available', 'assigned', 'in-transit', 'maintenance'], default: 'available' },
        },
      },
      UpdateWagonLocationRequest: {
        type: 'object',
        required: ['location'],
        properties: {
          location: { type: 'string', example: 'Nagpur' },
          status: { type: 'string', enum: ['available', 'assigned', 'in-transit', 'maintenance'] },
        },
      },
      // Route schemas
      Route: {
        type: 'object',
        properties: {
          _id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          source: { type: 'string', example: 'Mumbai' },
          destination: { type: 'string', example: 'Delhi' },
          optimizedPath: { type: 'array', items: { type: 'string' }, example: ['Mumbai', 'Surat', 'Vadodara', 'Ahmedabad', 'Udaipur', 'Jaipur', 'Delhi'] },
          totalDistance: { type: 'number', example: 1384 },
          estimatedTime: { type: 'number', example: 3321 },
          trafficFactor: { type: 'number', example: 1.0 },
          status: { type: 'string', enum: ['active', 'inactive', 'under-maintenance'], example: 'active' },
          delayMinutes: { type: 'number', example: 0 },
          elevationProfile: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                distance: { type: 'number', example: 100 },
                elevation: { type: 'number', example: 50 },
                station: { type: 'string', example: 'Surat' },
              },
            },
          },
        },
      },
      OptimizeRouteRequest: {
        type: 'object',
        required: ['source', 'destination'],
        properties: {
          source: { type: 'string', example: 'Mumbai' },
          destination: { type: 'string', example: 'Delhi' },
          trafficFactor: { type: 'number', example: 1.0, default: 1.0 },
        },
      },
      AlternativeRoutesRequest: {
        type: 'object',
        required: ['source', 'destination'],
        properties: {
          source: { type: 'string', example: 'Mumbai' },
          destination: { type: 'string', example: 'Delhi' },
          k: { type: 'integer', example: 3, default: 3 },
          trafficFactor: { type: 'number', example: 1.0, default: 1.0 },
        },
      },
      RouteOptimizationResponse: {
        type: 'object',
        properties: {
          route: { $ref: '#/components/schemas/Route' },
          geojson: {
            type: 'object',
            properties: {
              type: { type: 'string', example: 'LineString' },
              coordinates: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
            },
          },
          optimization: {
            type: 'object',
            properties: {
              pathFound: { type: 'boolean', example: true },
              stops: { type: 'integer', example: 7 },
              totalDistance: { type: 'number', example: 1384 },
              estimatedTimeHours: { type: 'string', example: '55.4' },
              dataSource: { type: 'string', example: 'Railway Network Graph' },
              avgSpeedKmph: { type: 'number', example: 25 },
            },
          },
        },
      },
      DistanceMatrixResponse: {
        type: 'object',
        properties: {
          matrix: {
            type: 'object',
            additionalProperties: {
              type: 'object',
              additionalProperties: {
                type: 'object',
                properties: {
                  distance: { type: 'number' },
                  duration: { type: 'number' },
                },
              },
            },
          },
        },
      },
      StationCoordinate: {
        type: 'object',
        properties: {
          station: { type: 'string' },
          coordinates: { type: 'array', items: { type: 'number' } },
        },
      },
      // Simulation schemas
      SimulationRequest: {
        type: 'object',
        required: ['source', 'destination'],
        properties: {
          source: { type: 'string', example: 'Mumbai' },
          destination: { type: 'string', example: 'Delhi' },
          wagonCount: { type: 'integer', example: 3, default: 3 },
          speedMultiplier: { type: 'number', example: 1.0, default: 1.0 },
        },
      },
      SimulationResult: {
        type: 'object',
        properties: {
          simulationId: { type: 'string', example: 'sim_1234567890' },
          source: { type: 'string', example: 'Mumbai' },
          destination: { type: 'string', example: 'Delhi' },
          totalDistance: { type: 'number', example: 1384 },
          totalTimeMinutes: { type: 'number', example: 3321 },
          routePath: { type: 'array', items: { type: 'string' }, example: ['Mumbai', 'Surat', 'Vadodara', 'Ahmedabad', 'Udaipur', 'Jaipur', 'Delhi'] },
          wagons: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', example: '507f1f77bcf86cd799439011' },
                number: { type: 'string', example: 'BFKN123456' },
                events: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      step: { type: 'integer' },
                      event: { type: 'string' },
                      location: { type: 'string' },
                      timestamp: { type: 'string', format: 'date-time' },
                    },
                  },
                },
              },
            },
          },
          summary: {
            type: 'object',
            properties: {
              stopsCount: { type: 'integer', example: 6 },
              onTime: { type: 'boolean', example: true },
              avgSpeed: { type: 'number', example: 25 },
              fuelConsumption: { type: 'number', example: 2500 },
            },
          },
        },
      },
      // Demand Prediction schemas
      DemandPredictionRequest: {
        type: 'object',
        properties: {
          station: { type: 'string', example: 'Mumbai' },
          commodity: { type: 'string', example: 'Coal' },
          monthsAhead: { type: 'integer', example: 3, default: 3 },
        },
      },
      DemandPredictionResponse: {
        type: 'object',
        properties: {
          station: { type: 'string' },
          commodity: { type: 'string' },
          predictions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                month: { type: 'string', example: '2026-09' },
                predictedDemand: { type: 'number', example: 50000 },
                confidence: { type: 'number', example: 0.85 },
                lowerBound: { type: 'number', example: 42000 },
                upperBound: { type: 'number', example: 58000 },
              },
            },
          },
          modelVersion: { type: 'string', example: 'v2.1.0' },
          trainedOn: { type: 'string', format: 'date-time' },
        },
      },
      // AI Recommendation schemas
      AIRecommendationRequest: {
        type: 'object',
        properties: {
          context: {
            type: 'object',
            properties: {
              userId: { type: 'string' },
              role: { type: 'string', enum: ['industry', 'operator'] },
              currentLoad: { type: 'number' },
              networkStatus: { type: 'string' },
            },
          },
          type: { type: 'string', enum: ['route', 'wagon_allocation', 'schedule', 'maintenance'], example: 'route' },
        },
      },
      AIRecommendationResponse: {
        type: 'object',
        properties: {
          recommendations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                type: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                confidence: { type: 'number', minimum: 0, maximum: 1 },
                impact: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
                reasoning: { type: 'string' },
                actionable: { type: 'boolean' },
                estimatedSavings: { type: 'number' },
                estimatedTimeSaving: { type: 'number' },
              },
            },
          },
          modelVersion: { type: 'string' },
          generatedAt: { type: 'string', format: 'date-time' },
        },
      },
      // Alert schemas
      Alert: {
        type: 'object',
        properties: {
          _id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          message: { type: 'string', example: 'Wagon BFKN123456 maintenance overdue' },
          severity: { type: 'string', enum: ['info', 'warning', 'critical'], example: 'warning' },
          category: { type: 'string', enum: ['delay', 'wagon', 'route', 'maintenance', 'demand'], example: 'maintenance' },
          isResolved: { type: 'boolean', example: false },
          resolvedAt: { type: 'string', format: 'date-time' },
          resolvedBy: { type: 'string', example: '507f1f77bcf86cd799439012' },
          relatedEntity: { type: 'string', example: 'Wagon' },
          relatedEntityId: { type: 'string', example: '507f1f77bcf86cd799439013' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ResolveAlertRequest: {
        type: 'object',
        properties: {
          // Body can be empty, resolved by current user
        },
      },
      // Analytics schemas
      AnalyticsRecord: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          station: { type: 'string' },
          commodity: { type: 'string' },
          month: { type: 'string', example: '2026-08' },
          volume: { type: 'number' },
          revenue: { type: 'number' },
          source: { type: 'string', enum: ['data.gov.in', 'fois', 'internal', 'operator-entered'], example: 'data.gov.in' },
        },
      },
      // Rake schemas
      Rake: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          rakeNumber: { type: 'string', example: 'RAKE001' },
          status: { type: 'string', enum: ['forming', 'formed', 'departed', 'in-transit', 'arrived'], example: 'forming' },
          wagons: { type: 'array', items: { type: 'string' } },
          source: { type: 'string', example: 'Mumbai' },
          destination: { type: 'string', example: 'Delhi' },
          estimatedDeparture: { type: 'string', format: 'date-time' },
          actualDeparture: { type: 'string', format: 'date-time' },
          freightRequestId: { type: 'string', example: '507f1f77bcf86cd799439011' },
        },
      },
      RakeCreateRequest: {
        type: 'object',
        required: ['rakeNumber'],
        properties: {
          rakeNumber: { type: 'string', example: 'RAKE001' },
          source: { type: 'string', example: 'Mumbai' },
          destination: { type: 'string', example: 'Delhi' },
          estimatedDeparture: { type: 'string', format: 'date-time' },
          freightRequestId: { type: 'string', example: '507f1f77bcf86cd799439011' },
        },
      },
      // Health check schemas
      HealthCheck: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['OK', 'READY', 'NOT_READY'] },
          service: { type: 'string', example: 'AFIS Backend' },
          version: { type: 'string', example: '1.0.0' },
          timestamp: { type: 'string', format: 'date-time' },
          uptime: { type: 'number', example: 3600 },
          checks: {
            type: 'object',
            properties: {
              mongodb: { type: 'object', properties: { healthy: { type: 'boolean' }, latency: { type: 'number' } } },
              redis: { type: 'object', properties: { healthy: { type: 'boolean' } } },
              externalApis: {
                type: 'object',
                properties: {
                  rapidapi: { type: 'object', properties: { healthy: { type: 'boolean' } } },
                  openrouteservice: { type: 'object', properties: { healthy: { type: 'boolean' } } },
                  datagov: { type: 'object', properties: { healthy: { type: 'boolean' } } },
                },
              },
            },
          },
          memory: {
            type: 'object',
            properties: {
              rss: { type: 'number' },
              heapTotal: { type: 'number' },
              heapUsed: { type: 'number' },
              external: { type: 'number' },
            },
          },
        },
      },
    },
    parameters: {
      page: {
        name: 'page',
        in: 'query',
        description: 'Page number',
        schema: { type: 'integer', default: 1, minimum: 1 },
      },
      limit: {
        name: 'limit',
        in: 'query',
        description: 'Items per page',
        schema: { type: 'integer', default: 10, minimum: 1, maximum: 100 },
      },
      status: {
        name: 'status',
        in: 'query',
        description: 'Filter by status',
        schema: { type: 'string' },
      },
      severity: {
        name: 'severity',
        in: 'query',
        description: 'Filter by severity',
        schema: { type: 'string', enum: ['info', 'warning', 'critical'] },
      },
      category: {
        name: 'category',
        in: 'query',
        description: 'Filter by category',
        schema: { type: 'string' },
      },
      resolved: {
        name: 'resolved',
        in: 'query',
        description: 'Filter by resolved status',
        schema: { type: 'string', enum: ['true', 'false'] },
      },
    },
  },
  security: [
    { bearerAuth: [] },
  ],
  tags: [
    { name: 'Authentication', description: 'User authentication and authorization' },
    { name: 'Freight Requests', description: 'Freight booking and tracking' },
    { name: 'Wagons', description: 'Wagon fleet management and tracking' },
    { name: 'Rakes', description: 'Rake formation and management' },
    { name: 'Routes', description: 'Route optimization and management' },
    { name: 'Simulation', description: 'Digital twin simulation' },
    { name: 'Demand Prediction', description: 'AI-powered demand forecasting' },
    { name: 'Analytics', description: 'Business analytics and government data' },
    { name: 'Alerts', description: 'Alert management and monitoring' },
    { name: 'AI & ML', description: 'AI recommendations and model management' },
    { name: 'Health', description: 'Health checks and monitoring' },
    { name: 'Metrics', description: 'Prometheus metrics endpoint' },
  ],
};

const options = {
  definition: swaggerDefinition,
  apis: [
    './src/routes/*.ts',
    './src/controllers/*.ts',
    './src/docs/*.ts',
  ],
};

const swaggerSpec = swaggerJSDoc(options);

export function setupSwagger(app: Application): void {
  // Serve Swagger UI at /api/docs (only in non-production)
  if (env.NODE_ENV !== 'production') {
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
      customCss: '.swagger-ui .topbar { display: none }',
      customSiteTitle: 'AFIS API Documentation',
      customfavIcon: '/favicon.ico',
      swaggerOptions: {
        persistAuthorization: true,
        displayRequestDuration: true,
        filter: true,
        showExtensions: true,
        showCommonExtensions: true,
      },
    }));
    console.log('Swagger UI available at /api/docs');
  }

  // Serve raw OpenAPI spec at /api/docs/json
  app.get('/api/docs/json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerSpec);
  });

  // Serve YAML version at /api/docs/yaml
  app.get('/api/docs/yaml', (_req, res) => {
    const yaml = require('js-yaml');
    res.setHeader('Content-Type', 'application/yaml');
    res.send(yaml.dump(swaggerSpec));
  });
}

export { swaggerSpec };
export default swaggerSpec;