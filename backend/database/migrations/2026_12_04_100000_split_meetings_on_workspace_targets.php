<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Meetings delivered are entered by the team (Instantly has no meeting data).
 * Track each stage — booked, attended, qualified — so the plan-vs-actual view
 * can compare the whole meeting funnel, not just the committed stage.
 * The old single `meetings_to_date` value moves into its committed stage.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('workspace_targets', function (Blueprint $table) {
            $table->unsignedInteger('booked_to_date')->nullable()->after('commitment_type');
            $table->unsignedInteger('attended_to_date')->nullable()->after('booked_to_date');
            $table->unsignedInteger('qualified_to_date')->nullable()->after('attended_to_date');
        });

        foreach (['booked', 'attended', 'qualified'] as $type) {
            DB::table('workspace_targets')->where('commitment_type', $type)->whereNotNull('meetings_to_date')
                ->update(["{$type}_to_date" => DB::raw('meetings_to_date')]);
        }

        Schema::table('workspace_targets', function (Blueprint $table) {
            $table->dropColumn('meetings_to_date');
        });
    }

    public function down(): void
    {
        Schema::table('workspace_targets', function (Blueprint $table) {
            $table->unsignedInteger('meetings_to_date')->nullable();
        });
        foreach (['booked', 'attended', 'qualified'] as $type) {
            DB::table('workspace_targets')->where('commitment_type', $type)
                ->update(['meetings_to_date' => DB::raw("{$type}_to_date")]);
        }
        Schema::table('workspace_targets', function (Blueprint $table) {
            $table->dropColumn(['booked_to_date', 'attended_to_date', 'qualified_to_date']);
        });
    }
};
