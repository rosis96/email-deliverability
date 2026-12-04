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
            'meetings_to_date' => 'integer',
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
