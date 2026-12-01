import { backfillCustomerIds } from '../../scripts/backfill-customer-ids';
import User from '../models/User';
import FreightRequest from '../models/FreightRequest';

jest.mock('../models/User');
jest.mock('../models/FreightRequest');

const mockUser = User as jest.Mocked<typeof User>;
const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;

describe('backfillCustomerIds (IP-06)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (mockUser as any).updateOne = jest.fn();
    (mockFreightRequest as any).updateMany = jest.fn();
  });

  it('runs safely in dry-run mode without modifying database records', async () => {
    const mockEligibleUsers = [
      {
        _id: '507f1f77bcf86cd799439011',
        email: 'rajesh@coalindia.com',
        company: 'Coal India Ltd',
        role: 'industry',
      },
      {
        _id: '507f1f77bcf86cd799439022',
        email: 'amit@tatasteel.com',
        company: 'Tata Steel Ltd',
        role: 'industry',
      },
    ];

    mockUser.find.mockResolvedValue(mockEligibleUsers as any);
    mockUser.findOne.mockResolvedValue(null as any);
    mockFreightRequest.countDocuments.mockResolvedValue(3);

    const result = await backfillCustomerIds({ dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.totalEligibleUsers).toBe(2);
    expect(result.assignedUsers).toBe(2);
    expect(result.updatedFreightRequests).toBe(6);
    expect(result.assignments).toHaveLength(2);
    expect(result.assignments[0].customerId).toMatch(/^AFIS-CUST-[0-9A-F]{10}$/);
    expect(result.assignments[1].customerId).toMatch(/^AFIS-CUST-[0-9A-F]{10}$/);

    // Verify no updates occurred in dry-run mode
    expect(mockUser.updateOne).not.toHaveBeenCalled();
    expect(mockFreightRequest.updateMany).not.toHaveBeenCalled();
  });

  it('executes live backfill and persists customerId to users and freight requests', async () => {
    const mockEligibleUsers = [
      {
        _id: '507f1f77bcf86cd799439011',
        email: 'rajesh@coalindia.com',
        company: 'Coal India Ltd',
        role: 'industry',
      },
    ];

    mockUser.find.mockResolvedValue(mockEligibleUsers as any);
    mockUser.findOne.mockResolvedValue(null as any);
    mockFreightRequest.countDocuments.mockResolvedValue(4);
    mockUser.updateOne.mockResolvedValue({ modifiedCount: 1 } as any);
    mockFreightRequest.updateMany.mockResolvedValue({ modifiedCount: 4 } as any);

    const result = await backfillCustomerIds({ dryRun: false });

    expect(result.dryRun).toBe(false);
    expect(result.assignedUsers).toBe(1);
    expect(result.updatedFreightRequests).toBe(4);
    expect(mockUser.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: '507f1f77bcf86cd799439011' }),
      expect.objectContaining({
        $set: expect.objectContaining({
          customerId: expect.stringMatching(/^AFIS-CUST-[0-9A-F]{10}$/),
        }),
      })
    );
    expect(mockFreightRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ userId: '507f1f77bcf86cd799439011' }),
      expect.objectContaining({
        $set: expect.objectContaining({
          customerId: expect.stringMatching(/^AFIS-CUST-[0-9A-F]{10}$/),
        }),
      })
    );
  });

  it('is completely idempotent when all eligible accounts already have customerId', async () => {
    mockUser.find.mockResolvedValue([]); // No eligible users without customerId

    const result = await backfillCustomerIds({ dryRun: false });

    expect(result.totalEligibleUsers).toBe(0);
    expect(result.assignedUsers).toBe(0);
    expect(result.updatedFreightRequests).toBe(0);
    expect(mockUser.updateOne).not.toHaveBeenCalled();
    expect(mockFreightRequest.updateMany).not.toHaveBeenCalled();
  });
});
