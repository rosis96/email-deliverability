<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Monthly meeting commitment per workspace (ported from Campaign OS
 * workspace_targets), plus the meetings delivered so far. Instantly has no
 * booked-meetings figure, so meetings are entered by the team; everything else
 * (sent, replies, opportunities) is read live from Instantly.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workspace_targets', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('period', 7); // YYYY-MM
            $table->unsignedInteger('meeting_commitment');
            $table->string('commitment_type', 12)->default('booked'); // booked | attended | qualified
            $table->unsignedInteger('meetings_to_date')->nullable(); // null = not reported yet
            $table->text('notes')->nullable();
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->unique(['workspace_id', 'period']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workspace_targets');
    }
};
