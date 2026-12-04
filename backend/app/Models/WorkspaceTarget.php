<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class WorkspaceTarget extends Model
{
    use HasUuids;

    public const TYPES = ['booked', 'attended', 'qualified'];

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'meeting_commitment' => 'integer',
            'booked_to_date' => 'integer',
            'attended_to_date' => 'integer',
            'qualified_to_date' => 'integer',
        ];
    }

    /** Meetings delivered at the committed stage (null = not reported yet). */
    public function delivered(): ?int
    {
        return $this->{$this->commitment_type.'_to_date'};
    }

    /** API shape shared by the target and overview endpoints. */
    public static function present(?self $t, string $period): array
    {
        return [
            'period' => $period,
            'meeting_commitment' => $t?->meeting_commitment,
            'commitment_type' => $t?->commitment_type ?? 'booked',
            'booked_to_date' => $t?->booked_to_date,
            'attended_to_date' => $t?->attended_to_date,
            'qualified_to_date' => $t?->qualified_to_date,
            'meetings_to_date' => $t?->delivered(),
            'notes' => $t?->notes,
            'updated_at' => $t?->updated_at,
            'updated_by' => $t?->updater?->name,
        ];
    }

    public function workspace(): BelongsTo
    {
        return $this->belongsTo(Workspace::class);
    }

    public function updater(): BelongsTo
    {
        return $this->belongsTo(User::class, 'updated_by');
    }
}
